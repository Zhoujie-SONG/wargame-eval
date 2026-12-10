"""用当前 Python 在本机逐题运行自己的 submission/agent.py，生成预测 JSONL。"""
import argparse
import base64
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile


KIT = Path(__file__).resolve().parents[1]
LIMIT_BYTES = 16 * 1024 * 1024  # submission/agent.py 的标准输入上限
MIME = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp'}
LETTERS = tuple('ABCDEFGH')


def make_request(row, base):
    text = row['text']
    options = row['options']
    if not isinstance(text, str) or not text.strip():
        raise ValueError('题干为空')
    if row['question_type'] not in ('single_choice', 'multiple_choice'):
        raise ValueError('不支持的题型')
    if (not isinstance(options, list) or not options
            or any(letter not in LETTERS for letter in options)
            or len(set(options)) != len(options)):
        raise ValueError('options 应为互不重复的 A–H 选项字母')
    relative = Path(row['image'])
    if relative.is_absolute() or relative.anchor:
        raise ValueError('image 应为相对于题目 JSON 的路径')
    image = (base / relative).resolve()
    if not image.is_relative_to(base.resolve()):
        raise ValueError('图片路径超出了公开题包目录')
    mime = MIME.get(image.suffix.lower())
    if not mime:
        raise ValueError('图片应为 PNG、JPEG 或 WebP')
    if image.stat().st_size > LIMIT_BYTES * 3 // 4:
        raise ValueError('图片编码后超过 16 MiB 输入上限')
    encoded = base64.b64encode(image.read_bytes()).decode('ascii')
    content = [{'type': 'text', 'text': text},
               {'type': 'image_url', 'image_url': {'url': f'data:{mime};base64,{encoded}'}}]
    request = {'question_id': row['question_id'], 'question_type': row['question_type'],
               'options': options, 'messages': [{'role': 'user', 'content': content}]}
    payload = (json.dumps(request, ensure_ascii=False, separators=(',', ':')) + '\n').encode('utf-8')
    if len(payload) > LIMIT_BYTES:
        raise ValueError('题目和图片合计超过 16 MiB 输入上限')
    return payload


def ask(entrypoint, payload, qid, env, timeout):
    with tempfile.TemporaryDirectory(prefix='public-qa-') as scratch:
        result = subprocess.run([sys.executable, '-u', str(entrypoint)], input=payload, cwd=scratch,
                                env=env, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=timeout)
    if result.returncode:
        raise ValueError(f'agent.py 退出码 {result.returncode}')
    lines = result.stdout.decode('utf-8').splitlines()
    if len(lines) != 1:
        raise ValueError('agent.py 应仅输出一行 JSON')
    output = json.loads(lines[0])
    if (not isinstance(output, dict) or set(output) != {'question_id', 'answer'}
            or output['question_id'] != qid or not isinstance(output['answer'], str) or not output['answer'].strip()):
        raise ValueError('agent.py 输出须包含匹配的 question_id 和非空字符串 answer')
    return output['answer']


def main():
    parser = argparse.ArgumentParser(description=__doc__, epilog=(
        '使用默认模板时，先设置 WARGAME_MODEL_BASE_URL、WARGAME_MODEL_NAME 和 WARGAME_ACCESS_TOKEN。'
        '本机执行会使用所配置的模型。'))
    parser.add_argument('--questions', required=True, type=Path, help='公开题目 JSON 数组')
    parser.add_argument('--output', required=True, type=Path, help='本次预测 JSONL 文件（覆盖）')
    parser.add_argument('--limit', type=int, help='仅运行前 N 道题')
    args = parser.parse_args()
    if args.limit is not None and args.limit < 1:
        parser.error('--limit 应为正整数')
    agent = KIT / 'submission' / 'agent.py'
    rules = KIT / 'official_resources' / 'rules' / 'rules.md'
    if not agent.is_file() or not rules.is_file():
        parser.error('请在完整套件内运行，缺少 submission/agent.py 或 official_resources/rules/rules.md')
    if args.output.resolve() in (args.questions.resolve(), agent.resolve(), rules.resolve()):
        parser.error('--output 不能覆盖输入、程序或规则文件')
    env = os.environ.copy()
    env.update(WARGAME_RULES_PATH=str(rules), PYTHONUTF8='1', PYTHONDONTWRITEBYTECODE='1')
    env.setdefault('WARGAME_MAX_CALLS', '1')
    env.setdefault('WARGAME_MAX_OUTPUT_TOKENS', '1024')
    env.setdefault('WARGAME_TIMEOUT_SECONDS', '120')
    missing = [name for name in ('WARGAME_MODEL_BASE_URL', 'WARGAME_MODEL_NAME', 'WARGAME_ACCESS_TOKEN') if not env.get(name)]
    if missing:
        parser.error('请先在本地配置模型环境变量：' + ', '.join(missing))
    try:
        timeout = float(env['WARGAME_TIMEOUT_SECONDS'])
    except ValueError:
        parser.error('WARGAME_TIMEOUT_SECONDS 应为秒数')
    if not math.isfinite(timeout) or not 0 < timeout <= 3600:
        parser.error('WARGAME_TIMEOUT_SECONDS 应大于 0 且不超过 3600')
    try:
        rows = json.loads(args.questions.read_text(encoding='utf-8-sig'))
        if not isinstance(rows, list):
            parser.error('--questions 应为题目 JSON 数组')
        rows = rows[:args.limit]
        args.output.parent.mkdir(parents=True, exist_ok=True)
        failed = 0
        with args.output.open('w', encoding='utf-8', newline='\n') as stream:
            for index, row in enumerate(rows, 1):
                qid = row.get('question_id') if isinstance(row, dict) else None
                if not isinstance(qid, str):
                    qid = ''
                answer = ''
                try:
                    if not qid.strip():
                        raise ValueError('缺少有效的 question_id')
                    answer = ask(agent, make_request(row, args.questions.parent), qid, env, timeout)
                except (ValueError, KeyError, TypeError, OSError, subprocess.TimeoutExpired) as exc:
                    failed += 1
                    reason = f'超过 {timeout:g} 秒' if isinstance(exc, subprocess.TimeoutExpired) else str(exc)
                    print(f'第 {index} 题 {qid or ""} 失败，{reason}', file=sys.stderr)
                stream.write(json.dumps({'question_id': qid or '', 'answer': answer}, ensure_ascii=False) + '\n')
                stream.flush()
    except (OSError, ValueError) as exc:
        parser.exit(2, f'读写失败，{exc}\n')
    print(f'预测已写入 {args.output}，共 {len(rows)} 题，失败 {failed} 题。', file=sys.stderr)


if __name__ == '__main__':
    main()
