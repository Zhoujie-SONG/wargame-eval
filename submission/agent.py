"""One public QA request in; one validated answer out. Logs belong on stderr."""
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / 'src'))
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')
if hasattr(sys.stderr, 'reconfigure'):
    sys.stderr.reconfigure(encoding='utf-8')

from participant.solver import solve
from participant.tools import validate_request
from runtime.agent.client import ModelClient


def main():
    try:
        raw = sys.stdin.buffer.read(16 * 1024 * 1024 + 1)
        if not raw or len(raw) > 16 * 1024 * 1024:
            raise ValueError('Input is empty or exceeds 16 MiB')
        request = json.loads(raw.decode('utf-8'))
        validate_request(request)
        answer = solve(request, ModelClient.from_environment(), ROOT)
        print(json.dumps({'question_id': request['question_id'], 'answer': answer},
                         ensure_ascii=False, allow_nan=False))
        return 0
    except Exception as exc:
        # Do not echo provider response bodies, credentials, or question contents.
        print('AGENT_ERROR: ' + type(exc).__name__, file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
