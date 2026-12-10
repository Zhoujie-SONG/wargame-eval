"""Content-addressed submissions; validation never imports participant code."""
import asyncio
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import tempfile
import zipfile
import struct
import zlib
from uuid import uuid4

from app import settings
from app.db import db, dumps
from app.core.security import credentials
from app.schemas import PromptConfig
from app.core.prompt_manager import version as prompt_version
from app.services import agent_runtime
from app.services.runs import now

MAX_ZIP = 20 * 1024 * 1024
MAX_TOTAL = 32_000_000
PROTOCOL = 'wargame_qa_agent_v1'
RULES_VERSION = 'wargame-rules-v1'
_selftests = set()
_RESERVED = re.compile(r'(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\..*)?$', re.I)


def _json(raw):
    def unique(pairs):
        value = {}
        for key, item in pairs:
            if key in value:
                raise ValueError('JSON 字段重复')
            value[key] = item
        return value
    return json.loads(raw, object_pairs_hook=unique)


def validate_zip(raw):
    if not raw or len(raw) > MAX_ZIP:
        raise ValueError('ZIP 不能为空，压缩文件最多 20 MiB')
    files = {}
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            items = archive.infolist()
            if not 1 <= len(items) <= 512 or sum(x.file_size for x in items) > MAX_TOTAL:
                raise ValueError('ZIP 最多 512 项，解压总量最多 32 MB')
            prefix = 'submission/' if items and all(x.filename.startswith('submission/') for x in items) else ''
            seen = set()
            for item in items:
                if item.orig_filename != item.filename or '\\' in item.orig_filename or '\x00' in item.orig_filename:
                    raise ValueError('ZIP 路径包含无效分隔符或空字符')
                name = item.filename[len(prefix):]
                if not name and item.is_dir():
                    continue
                parts = name.rstrip('/').split('/')
                if (not all(re.fullmatch(r'[A-Za-z0-9_.-]{1,120}', x) and x not in ('.', '..')
                            and not x.endswith('.') and not _RESERVED.fullmatch(x) for x in parts)
                        or len(name) > 220 or item.flag_bits & 1):
                    raise ValueError('ZIP 路径无效：仅支持英文路径，不允许上级目录、加密或特殊文件名')
                canonical = '/'.join(parts).lower()
                if canonical in seen:
                    raise ValueError('ZIP 包含重复或大小写冲突的路径')
                seen.add(canonical)
                mode = stat.S_IFMT(item.external_attr >> 16)
                if mode not in (0, stat.S_IFREG, stat.S_IFDIR) or (mode == stat.S_IFDIR) != item.is_dir() and mode:
                    raise ValueError('ZIP 不能包含链接或特殊文件')
                if item.is_dir():
                    continue
                if (parts[0] not in ('src', 'resources', 'docs') and name not in ('agent.json', 'agent.py', 'requirements.lock', 'README.md')
                        or PurePosixPath(name).suffix not in ('.py', '.md', '.json', '.jsonl', '.txt', '.lock')
                        or item.file_size > 16 * 1024 * 1024):
                    raise ValueError('ZIP 包含不支持的文件；请按 submission 模板打包')
                files[name] = archive.read(item)
            if not {'agent.json', 'agent.py', 'requirements.lock'} <= files.keys():
                raise ValueError('缺少 agent.json、agent.py 或 requirements.lock')
            for name in files:
                if any('/'.join(name.split('/')[:i]).lower() in {x.lower() for x in files}
                       for i in range(1, len(name.split('/')))):
                    raise ValueError('ZIP 的文件与目录路径冲突')
            manifest = _json(files['agent.json'].decode('utf-8-sig'))
            expected = {'protocol_version', 'name', 'version', 'runtime', 'entrypoint', 'dependency_lock'}
            if not isinstance(manifest, dict) or not expected <= manifest.keys() or manifest.keys() - expected - {'display_name', 'rules_version'}:
                raise ValueError('agent.json 字段不符合模板')
            if (manifest['protocol_version'] != PROTOCOL or manifest['runtime'] != 'wargame-python-v1'
                    or manifest['entrypoint'] != ['python', '-u', 'agent.py'] or manifest['dependency_lock'] != 'requirements.lock'
                    or manifest.get('rules_version', RULES_VERSION) != RULES_VERSION):
                raise ValueError('协议、运行环境、规则版本或入口不受支持')
            for key in ('name', 'version'):
                if not isinstance(manifest[key], str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,79}', manifest[key]):
                    raise ValueError('队伍 name 和 version 须为 1～80 位英文、数字、下划线、点或横线')
            display = manifest.get('display_name', manifest['name'])
            if not isinstance(display, str) or not display.strip() or len(display) > 80 or any(ord(x) < 32 for x in display):
                raise ValueError('display_name 须为 1～80 位可显示文字')
            lock = files['requirements.lock'].decode('utf-8-sig')
            if any(line.strip() and not line.lstrip().startswith('#') for line in lock.splitlines()):
                raise ValueError('当前官方运行环境仅含 Python 标准库，暂不允许自行安装依赖')
            return manifest, files
    except (zipfile.BadZipFile, UnicodeError, RuntimeError, NotImplementedError, json.JSONDecodeError, EOFError, zlib.error, struct.error, RecursionError):
        raise ValueError('ZIP 或 UTF-8 清单损坏，无法导入') from None


def _store():
    root = settings.HOME / 'agent_packages'
    root.mkdir(parents=True, exist_ok=True)
    return root


def _digest(raw):
    return hashlib.sha256(raw).hexdigest()


def _safe_tree(path, files):
    if not path.is_dir() or path.is_symlink():
        raise ValueError('冻结资源目录不存在或已改变')
    actual = {}
    for item in path.rglob('*'):
        if item.is_symlink() or (hasattr(item, 'is_junction') and item.is_junction()):
            raise ValueError('冻结资源不得包含链接')
        if item.is_file():
            actual[item.relative_to(path).as_posix()] = _digest(item.read_bytes())
    if actual != {name: _digest(raw) for name, raw in files.items()}:
        raise ValueError('冻结资源内容已改变，请重新上传或恢复原文件')


def rules_info():
    root = settings.ROOT / 'official_resources' / 'rules'
    meta = json.loads((root / 'manifest.json').read_text(encoding='utf-8'))
    if meta['source_sha256'] != _digest((root / 'rules.md').read_bytes()) or meta['chunks_sha256'] != _digest((root / 'chunks.jsonl').read_bytes()):
        raise ValueError('官方规则资源校验失败')
    return {'version': meta['rules_version'], 'sha256': meta['source_sha256']}


def _freeze_rules():
    info = rules_info()
    source = settings.ROOT / 'official_resources' / 'rules'
    files = {name: (source / name).read_bytes() for name in ('rules.md', 'manifest.json', 'chunks.jsonl')}
    identity = _digest(dumps({name: _digest(raw) for name, raw in files.items()}).encode())
    target = _store() / ('rules-' + identity)
    if not target.exists():
        temporary = Path(tempfile.mkdtemp(prefix='rules-', dir=_store()))
        try:
            for name, raw in files.items():
                (temporary / name).write_bytes(raw)
            try:
                temporary.rename(target)
            except FileExistsError:
                pass
        finally:
            if temporary.exists():
                shutil.rmtree(temporary)
    _safe_tree(target, files)
    return info, target / 'rules.md', identity


def _row(identity):
    with db() as c:
        row = c.execute('SELECT * FROM agent_packages WHERE id=?', (identity,)).fetchone()
    if not row:
        raise ValueError('参赛程序不存在')
    return dict(row)


def _public(row):
    manifest = json.loads(row['manifest'])
    with db() as c:
        link = c.execute('SELECT l.submission_id,s.model_id FROM agent_submission_links l JOIN submissions s ON s.id=l.submission_id WHERE l.package_id=?', (row['id'],)).fetchone()
    return {'id': row['id'], 'sha256': row['sha256'], 'name': manifest['name'],
            'display_name': manifest.get('display_name', manifest['name']), 'version': manifest['version'],
            'created_at': row['created_at'], 'selftest_status': row['selftest_status'], 'selftest_detail': row['selftest_detail'],
            'submission_id': link['submission_id'] if link else None, 'model_id': link['model_id'] if link else None}


def list_packages():
    with db() as c:
        rows = c.execute('SELECT * FROM agent_packages ORDER BY created_at DESC').fetchall()
    return {'packages': [_public(dict(row)) for row in rows], 'runtime': agent_runtime.runtime_status(), 'rules': rules_info()}


def upload(raw):
    manifest, files = validate_zip(raw)
    sha = _digest(raw)
    target = _store() / sha
    with db() as c:
        c.execute('BEGIN IMMEDIATE')
        existing = c.execute('SELECT * FROM agent_packages WHERE sha256=?', (sha,)).fetchone()
        if not existing:
            if not target.exists():
                temporary = Path(tempfile.mkdtemp(prefix='upload-', dir=_store()))
                try:
                    (temporary / 'source.zip').write_bytes(raw)
                    content = temporary / 'submission'
                    content.mkdir()
                    for name, data in files.items():
                        dest = content / name
                        dest.parent.mkdir(parents=True, exist_ok=True)
                        dest.write_bytes(data)
                    temporary.rename(target)
                finally:
                    if temporary.exists():
                        shutil.rmtree(temporary)
            _safe_tree(target / 'submission', files)
            identity = uuid4().hex
            c.execute('INSERT INTO agent_packages(id,sha256,manifest,created_at) VALUES(?,?,?,?)', (identity, sha, dumps(manifest), now()))
        else:
            identity = existing['id']
    return _public(_row(identity))


def freeze_package(identity, require_selftest=True):
    row = _row(identity)
    if require_selftest and row['selftest_status'] != 'passed':
        raise ValueError('参赛程序须先通过离线自检')
    runtime = agent_runtime.runtime_status()
    if not runtime['available']:
        raise ValueError(runtime['reason'])
    target = _store() / row['sha256']
    raw = (target / 'source.zip').read_bytes()
    if _digest(raw) != row['sha256']:
        raise ValueError('参赛包哈希校验失败')
    manifest, files = validate_zip(raw)
    _safe_tree(target / 'submission', files)
    rules, rules_path, resources_sha = _freeze_rules()
    frozen = {'id': identity, 'name': manifest['name'], 'display_name': manifest.get('display_name', manifest['name']),
            'version': manifest['version'], 'sha256': row['sha256'], 'protocol_version': PROTOCOL,
            'rules_version': rules['version'], 'rules_sha256': rules['sha256'], 'rules_resources_sha256': resources_sha,
            'package_path': str((target / 'submission').resolve()), 'rules_path': str(rules_path.resolve()),
            'image_id': runtime.get('image_id'), 'image': runtime['image']}
    if require_selftest and row['selftest_fingerprint'] != _selftest_fingerprint(frozen):
        raise ValueError('规则或隔离镜像已变化，请重新进行离线自检')
    return frozen


def _selftest_fingerprint(frozen):
    return _digest(dumps({key: frozen.get(key) for key in ('sha256', 'image_id', 'protocol_version', 'rules_resources_sha256')}).encode())


def validate_frozen(snapshot):
    runtime = agent_runtime.runtime_status()
    if not runtime['available']:
        raise ValueError(runtime['reason'])
    if runtime.get('image_id') != snapshot.get('image_id'):
        raise ValueError('运行镜像已改变，请重新预览并创建批次')
    expected = (_store() / snapshot['sha256'] / 'submission').resolve()
    if Path(snapshot['package_path']).resolve() != expected:
        raise ValueError('参赛程序冻结路径无效')
    raw = (expected.parent / 'source.zip').read_bytes()
    if _digest(raw) != snapshot['sha256']:
        raise ValueError('参赛包内容已改变')
    _, files = validate_zip(raw)
    _safe_tree(expected, files)
    rule_dir = (_store() / ('rules-' + snapshot['rules_resources_sha256'])).resolve()
    if Path(snapshot['rules_path']).resolve() != rule_dir / 'rules.md':
        raise ValueError('规则冻结路径无效')
    data = {name: (rule_dir / name).read_bytes() for name in ('rules.md', 'manifest.json', 'chunks.jsonl')}
    if (_digest(dumps({name: _digest(raw) for name, raw in data.items()}).encode()) != snapshot['rules_resources_sha256']
            or _digest(data['rules.md']) != snapshot['rules_sha256']):
        raise ValueError('冻结规则内容已改变')
    _safe_tree(rule_dir, data)


async def selftest(identity):
    if identity in _selftests:
        raise ValueError('该程序正在自检，请稍后查看结果')
    _selftests.add(identity)
    try:
        frozen = await asyncio.to_thread(freeze_package, identity, False)
        result = await agent_runtime.selftest_package(Path(frozen['package_path']), Path(frozen['rules_path']))
        await asyncio.to_thread(validate_frozen, frozen)
        status = 'passed' if result.get('ok') else 'failed'
        # Participant stdout/stderr is not reflected in this administrative page.
        detail = '隔离运行与模拟模型接口自检通过；未调用付费模型' if result.get('ok') else '隔离自检未通过，请检查标准输入输出、模型网关或超时；无付费请求'
        with db() as c:
            c.execute('UPDATE agent_packages SET selftest_status=?,selftest_detail=?,selftest_fingerprint=? WHERE id=?',
                      (status, detail, _selftest_fingerprint(frozen) if result.get('ok') else '', identity))
        return {'ok': bool(result.get('ok')), 'detail': detail, 'paid_model_calls': 0}
    finally:
        _selftests.discard(identity)


def register(identity, model_id):
    frozen = freeze_package(identity)
    with db() as c:
        c.execute('BEGIN IMMEDIATE')
        old = c.execute('SELECT s.id,s.model_id FROM agent_submission_links l JOIN submissions s ON s.id=l.submission_id WHERE l.package_id=?', (identity,)).fetchone()
        if old:
            if old['model_id'] != model_id:
                raise ValueError('已注册包的模型绑定不能更改，请使用新版本')
            return {'submission_id': old['id'], 'duplicate': True}
        model_row = c.execute('SELECT * FROM models WHERE id=?', (model_id,)).fetchone()
        if not model_row:
            raise ValueError('平台模型不存在')
        model = json.loads(model_row['body'])
        if model['provider'] == 'mock':
            raise ValueError('正式参赛请绑定真实平台模型；离线自检已内置模拟模型')
        credentials(model, model_row['secret'])
        if c.execute('SELECT 1 FROM submissions WHERE team_id=? AND version=?', (frozen['name'], frozen['version'])).fetchone():
            raise ValueError('该队伍版本已存在，请提高 agent.json 的 version 后重新打包')
        team = c.execute('SELECT name FROM teams WHERE id=?', (frozen['name'],)).fetchone()
        if team and team['name'] != frozen['display_name']:
            raise ValueError('同一队伍 name 的显示名称须保持一致')
        sid, pid = uuid4().hex, uuid4().hex
        prompt = PromptConfig(name=frozen['display_name']).model_dump()
        prompt['version'] = prompt_version(prompt)
        c.execute('INSERT OR IGNORE INTO teams VALUES(?,?)', (frozen['name'], frozen['display_name']))
        c.execute('INSERT INTO prompts VALUES(?,?)', (pid, dumps(prompt)))
        fp = _digest(dumps({'package': frozen['sha256'], 'model_id': model_id}).encode())
        c.execute('INSERT INTO submissions VALUES(?,?,?,?,?,?,?,?)', (sid, frozen['name'], frozen['version'], frozen['display_name'], model_id, pid, fp, now()))
        c.execute('INSERT INTO agent_submission_links VALUES(?,?)', (sid, identity))
    return {'submission_id': sid, 'duplicate': False}


def download_bundle(kind):
    source = settings.ROOT / ('submission' if kind == 'template' else 'official_resources/rules')
    output = io.BytesIO()
    with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(source.rglob('*')):
            if path.is_file() and '__pycache__' not in path.parts and path.suffix != '.pyc':
                archive.writestr(path.relative_to(source).as_posix(), path.read_bytes())
    return output.getvalue()


def developer_kit():
    output = io.BytesIO()
    with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
        for directory in ('submission', 'official_resources/rules'):
            for path in sorted((settings.ROOT / directory).rglob('*')):
                if path.is_file() and '__pycache__' not in path.parts and path.suffix != '.pyc':
                    archive.writestr(path.relative_to(settings.ROOT).as_posix(), path.read_bytes())
        for name in ('scripts/build_submission.py', 'scripts/run_public.py', 'scripts/score_public.py', 'docs/public-test-v1.md'):
            archive.writestr(name, (settings.ROOT / name).read_bytes())
        release = settings.ROOT / 'public_test/v1'
        for name in ('questions.json', 'answers.json', 'manifest.json', 'predictions.example.jsonl'):
            archive.writestr('public_test/v1/' + name, (release / name).read_bytes())
        questions = json.loads((release / 'questions.json').read_text(encoding='utf-8'))
        for name in sorted({question['image'] for question in questions}):
            if not re.fullmatch(r'images/[0-9a-f]{64}\.png', name):
                raise ValueError('公开题库图片路径无效')
            archive.writestr('public_test/v1/' + name, (release / name).read_bytes())
        archive.writestr('README.md', ('# 兵棋问答开发套件\n\n'
            '公开测试 v1 的 102 道题、截图和答案位于 public_test/v1/。'
            '请先阅读 docs/public-test-v1.md，按示例生成预测并在本地评分。\n\n'
            '使用 Python 3.10+。参见 submission/docs/participant_guide_zh.md。\n\n'
            '在本目录运行 `python scripts/build_submission.py local-mock` 做免费接口检查；'
            '运行 `python scripts/build_submission.py build` 生成 dist/submission_demo.zip，提交该 ZIP。\n\n'
            '修改 submission/src/participant/ 下的提示词、检索、工具和求解流程；'
            '官方规则位于 official_resources/rules/，平台评测时只读提供。'
            '本套件不包含隐藏题库、模型密钥或评测成绩。\n').encode('utf-8'))
    return output.getvalue()
