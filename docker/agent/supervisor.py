"""Trusted image entrypoint. Never import any module from /submission."""
import http.server
import json
import os
import secrets
import signal
import subprocess
import sys
import threading
import time

MAX_FRAME = 20 * 1024 * 1024
MAX_INPUT = 16 * 1024 * 1024
MAX_OUTPUT = 1024 * 1024


def decode(raw):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError('duplicate key')
            result[key] = value
        return result

    def reject(_):
        raise ValueError('nonfinite JSON')

    return json.loads(raw, object_pairs_hook=unique, parse_constant=reject)


def main():
    write_lock = threading.Lock()
    pending_lock = threading.Lock()
    pending = {}
    serial = 0

    def emit(value):
        raw = (json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':')) + '\n').encode('utf-8')
        if len(raw) > MAX_FRAME:
            raw = b'{"type":"fatal","code":"FRAME_LIMIT"}\n'
        with write_lock:
            sys.stdout.buffer.write(raw)
            sys.stdout.buffer.flush()

    raw = sys.stdin.buffer.readline(MAX_FRAME + 1)
    if not raw.endswith(b'\n') or len(raw) > MAX_FRAME:
        return 2
    initial = decode(raw)
    deadline = time.monotonic() + initial['timeout']
    token = secrets.token_urlsafe(32)

    def responses():
        while True:
            raw = sys.stdin.buffer.readline(MAX_FRAME + 1)
            if not raw or not raw.endswith(b'\n') or len(raw) > MAX_FRAME:
                return
            try:
                value = decode(raw)
                with pending_lock:
                    item = pending.get(value.get('id'))
                if item is not None and value.get('type') == 'model_response':
                    item[1].append(value)
                    item[0].set()
            except Exception:
                return

    class Gateway(http.server.BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.0'

        def log_message(self, *args):
            pass

        def answer(self, status, payload):
            raw = json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode('utf-8')
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_POST(self):
            nonlocal serial
            try:
                self.connection.settimeout(max(.1, deadline - time.monotonic()))
                length = self.headers.get('Content-Length', '')
                if (self.path != '/v1/chat/completions' or not length.isdigit()
                        or not 0 < int(length) <= MAX_INPUT or self.headers.get('Transfer-Encoding')
                        or self.headers.get('Authorization') != 'Bearer ' + token):
                    self.answer(403, {'error': {'code': 'GATEWAY_REQUEST_DENIED'}})
                    return
                payload = decode(self.rfile.read(int(length)))
                event, result = threading.Event(), []
                with pending_lock:
                    if pending:
                        self.answer(429, {'error': {'code': 'ONE_MODEL_CALL_AT_A_TIME'}})
                        return
                    serial += 1
                    identity = serial
                    pending[identity] = event, result
                try:
                    emit({'type': 'model_request', 'id': identity, 'payload': payload})
                    if not event.wait(max(0, deadline - time.monotonic())):
                        self.answer(504, {'error': {'code': 'QUESTION_TIMEOUT'}})
                        return
                    self.answer(result[0]['status'], result[0]['payload'])
                finally:
                    with pending_lock:
                        pending.pop(identity, None)
            except Exception:
                try:
                    self.answer(400, {'error': {'code': 'INVALID_MODEL_REQUEST'}})
                except Exception:
                    pass

    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Gateway)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    threading.Thread(target=responses, daemon=True).start()
    env = {'PATH': '/usr/local/bin:/usr/bin:/bin', 'HOME': '/scratch', 'LANG': 'C.UTF-8',
           'PYTHONUTF8': '1', 'PYTHONDONTWRITEBYTECODE': '1', 'PYTHONPATH': '/submission:/submission/src',
           'WARGAME_MODEL_BASE_URL': f'http://127.0.0.1:{server.server_port}/v1',
           'WARGAME_MODEL_NAME': initial['model'], 'WARGAME_ACCESS_TOKEN': token,
           'WARGAME_MAX_CALLS': str(initial['max_calls']),
           'WARGAME_MAX_OUTPUT_TOKENS': str(initial['max_output_tokens']),
           'WARGAME_TIMEOUT_SECONDS': str(initial['timeout']), 'WARGAME_RULES_PATH': '/rules/rules.md'}
    try:
        child = subprocess.Popen(['/usr/local/bin/python', '-u', '/submission/agent.py'], cwd='/scratch', env=env,
                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                 user=65534, group=65534, extra_groups=[], start_new_session=True)
    except Exception:
        emit({'type': 'fatal', 'code': 'PACKAGE_START_FAILED'})
        return 2
    output, errors, exceeded = bytearray(), bytearray(), threading.Event()

    def read_pipe(stream, target, cap):
        try:
            while True:
                chunk = stream.read(4096)
                if not chunk:
                    return
                if len(target) + len(chunk) > cap:
                    exceeded.set()
                    return
                target.extend(chunk)
        except Exception:
            exceeded.set()

    readers = [threading.Thread(target=read_pipe, args=(child.stdout, output, MAX_OUTPUT), daemon=True),
               threading.Thread(target=read_pipe, args=(child.stderr, errors, 65536), daemon=True)]
    for thread in readers:
        thread.start()
    try:
        child.stdin.write((json.dumps(initial['request'], ensure_ascii=False, allow_nan=False) + '\n').encode('utf-8'))
        child.stdin.close()
        emit({'type': 'started'})
        while child.poll() is None:
            if exceeded.is_set() or time.monotonic() >= deadline:
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                child.wait(timeout=3)
                emit({'type': 'fatal', 'code': 'OUTPUT_LIMIT' if exceeded.is_set() else 'QUESTION_TIMEOUT'})
                return 2
            time.sleep(.02)
        for thread in readers:
            thread.join(timeout=1)
        if exceeded.is_set():
            emit({'type': 'fatal', 'code': 'OUTPUT_LIMIT'})
        elif child.returncode != 0:
            emit({'type': 'fatal', 'code': 'PACKAGE_NONZERO_EXIT'})
        else:
            try:
                lines = output.decode('utf-8', errors='strict').splitlines()
                if len(lines) != 1:
                    raise ValueError()
                emit({'type': 'answer', 'text': lines[0]})
            except Exception:
                emit({'type': 'fatal', 'code': 'PACKAGE_OUTPUT_INVALID'})
    finally:
        if child.poll() is None:
            try:
                os.killpg(child.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            child.wait(timeout=3)
        server.shutdown()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
