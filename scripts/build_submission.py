"""Build a compatible ZIP, or smoke-test the template against a local fake model."""
import argparse
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import tempfile
import threading
import zipfile

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE = ROOT / 'submission'
RESOURCES = ROOT / 'official_resources' / 'rules'
REQUIRED = {'agent.json', 'agent.py', 'requirements.lock', 'README.md', 'docs/participant_guide_zh.md'}


def package_files(source):
    source = Path(source).resolve()
    paths = []
    for path in sorted(source.rglob('*')):
        if path.is_symlink():
            raise ValueError('Symlinks are not allowed in a submission')
        if not path.is_file() or '__pycache__' in path.parts or path.suffix == '.pyc':
            continue
        relative = path.relative_to(source).as_posix()
        components = relative.split('/')
        if (not all(re.fullmatch(r'[A-Za-z0-9_.-]+', part) for part in components)
                or relative not in REQUIRED and components[0] not in ('src', 'docs', 'resources')):
            raise ValueError('Unexpected submission path: ' + relative)
        if path.suffix not in ('.py', '.md', '.json', '.jsonl', '.txt', '.lock'):
            raise ValueError('Unsupported submission resource type: ' + relative)
        if path.stat().st_size > 16 * 1024 * 1024:
            raise ValueError('Submission file exceeds 16 MiB')
        paths.append((relative, path))
    names = {name for name, _ in paths}
    if not REQUIRED <= names:
        raise ValueError('Required files are missing: ' + ', '.join(sorted(REQUIRED - names)))
    if len(paths) > 512 or sum(path.stat().st_size for _, path in paths) > 32_000_000:
        raise ValueError('Submission exceeds the member or total-file limit')
    manifest = json.loads((source / 'agent.json').read_text(encoding='utf-8'))
    if manifest.get('protocol_version') != 'wargame_qa_agent_v1' or manifest.get('runtime') != 'wargame-python-v1':
        raise ValueError('Unsupported submission protocol/runtime')
    if manifest.get('entrypoint') != ['python', '-u', 'agent.py'] or manifest.get('dependency_lock') != 'requirements.lock':
        raise ValueError('The canonical entrypoint/dependency lock must be preserved')
    if any(line.strip() and not line.lstrip().startswith('#')
           for line in (source / 'requirements.lock').read_text(encoding='utf-8').splitlines()):
        raise ValueError('The initial runtime accepts no participant-installed dependencies')
    return paths


def build(source=TEMPLATE, output=None):
    source = Path(source).resolve()
    output = Path(output or ROOT / 'dist' / 'submission_demo.zip').resolve()
    if source == output or source in output.parents:
        raise ValueError('Write the ZIP outside the submission source directory')
    paths = package_files(source)
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
        for relative, path in paths:
            archive.write(path, relative)
    if output.stat().st_size > 20 * 1024 * 1024:
        raise ValueError('Compressed submission exceeds 20 MiB')
    return output


@contextmanager
def mock_gateway(answer='A', max_calls=3):
    if type(max_calls) is not int or not 1 <= max_calls <= 100:
        raise ValueError('Mock call budget must be an integer from 1 to 100')
    token = 'local-mock-' + secrets.token_hex(12)
    records = []
    state = {'requests': records, 'rejected_requests': 0}
    lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            if self.path != '/v1/chat/completions' or self.headers.get('Authorization') != 'Bearer ' + token:
                self.send_error(403)
                return
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 16 * 1024 * 1024:
                self.send_error(413)
                return
            value = json.loads(self.rfile.read(length))
            with lock:
                allowed = len(records) < max_calls
                if allowed:
                    records.append(value)
                else:
                    state['rejected_requests'] += 1
            if not allowed:
                self.send_error(429, 'Mock call budget exceeded')
                return
            result = {'choices': [{'message': {'content': answer}}],
                      'usage': {'prompt_tokens': 100, 'completion_tokens': 1, 'total_tokens': 101}}
            raw = json.dumps(result).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        state.update(url=f'http://127.0.0.1:{server.server_port}/v1', token=token)
        yield state
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def local_mock(source=TEMPLATE, rules_path=RESOURCES / 'rules.md', max_calls=3):
    source = Path(source).resolve()
    package_files(source)
    if not Path(rules_path).is_file():
        raise ValueError('Official rules file is missing')
    request = {'question_id': 'synthetic-interface-check', 'question_type': 'single_choice',
               'options': ['A', 'B'], 'messages': [{'role': 'user', 'content': [
                   {'type': 'text', 'text': '这是合成接口测试，不属于评测题库。请选择 A。'},
                   {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,'
                    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='}}]}]}
    with mock_gateway('A', max_calls) as mock, tempfile.TemporaryDirectory(prefix='wargame-template-') as temporary:
        env = {key: os.environ[key] for key in ('SYSTEMROOT', 'WINDIR', 'PATH', 'TEMP', 'TMP') if key in os.environ}
        env.update(PYTHONUTF8='1', PYTHONDONTWRITEBYTECODE='1', WARGAME_MODEL_BASE_URL=mock['url'],
                   WARGAME_MODEL_NAME='local-mock', WARGAME_ACCESS_TOKEN=mock['token'],
                   WARGAME_MAX_CALLS=str(max_calls), WARGAME_MAX_OUTPUT_TOKENS='1024',
                   WARGAME_TIMEOUT_SECONDS='15', WARGAME_RULES_PATH=str(Path(rules_path).resolve()))
        result = subprocess.run([sys.executable, '-u', str(source / 'agent.py')],
                                input=json.dumps(request, ensure_ascii=False).encode('utf-8'),
                                capture_output=True, cwd=temporary, env=env, timeout=20)
        if result.returncode != 0:
            raise RuntimeError('Template process failed: ' + result.stderr.decode('utf-8', errors='replace')[:300])
        answer = json.loads(result.stdout.decode('utf-8'))
        if answer != {'question_id': request['question_id'], 'answer': 'A'}:
            raise RuntimeError('Template output did not match the synthetic test')
        if mock['rejected_requests'] or len(mock['requests']) > max_calls:
            raise RuntimeError('Template exceeded the mock model call budget')
        return {'ok': True, 'question_id': request['question_id'], 'answer': answer['answer'],
                'mock_calls': len(mock['requests']), 'max_calls': max_calls, 'external_api_calls': 0}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=('build', 'local-mock'), nargs='?', default='build')
    parser.add_argument('--source', type=Path, default=TEMPLATE)
    parser.add_argument('--output', type=Path)
    parser.add_argument('--rules', type=Path, default=RESOURCES / 'rules.md')
    parser.add_argument('--calls', type=int, default=3, help='Local mock model call cap (1-100; default 3)')
    arguments = parser.parse_args()
    if arguments.command == 'build':
        print(str(build(arguments.source, arguments.output)))
    else:
        print(json.dumps(local_mock(arguments.source, arguments.rules, arguments.calls), ensure_ascii=False))
