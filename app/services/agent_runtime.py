"""Trusted Docker bridge. Uploaded Python is never imported or run on the host.

The immutable image owns the supervisor and its attached pipes. The untrusted
child only sees public question data, approved rules, and a per-question token.
All paid requests pass through the existing cancellable ModelClient transport.
"""
import asyncio
import base64
import copy
import inspect
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import threading
import time
import uuid

import httpx

from app.core.answer_parser import parse_answer
from app.core.inference import Stopped
from app.core.model_client import OpenAIClient

MAX_INPUT_BYTES = 16 * 1024 * 1024
MAX_FRAME_BYTES = 20 * 1024 * 1024
MAX_OUTPUT_BYTES = 1024 * 1024
MAX_PACKAGE_BYTES = 64 * 1024 * 1024
IMAGE_DEFAULT = 'wargame-agent-python:v1'
_IMAGE = re.compile(r'[A-Za-z0-9][A-Za-z0-9_./:@-]{0,240}\Z')
_ORPHANS = set()
_ORPHANS_LOCK = threading.Lock()


def _docker_binary():
    found = shutil.which('docker')
    if found:
        return found
    # A long-running web service does not inherit PATH changes made by a newly
    # installed Docker Desktop. Resolve only known installation locations.
    locations = [('LOCALAPPDATA', 'Programs/DockerDesktop/resources/bin/docker.exe'),
                 ('ProgramFiles', 'Docker/Docker/resources/bin/docker.exe')]
    for variable, relative in locations:
        base = os.environ.get(variable)
        if base:
            candidate = Path(base) / relative
            if candidate.is_file():
                return str(candidate)
    return None


def _encode(value):
    return (json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':')) + '\n').encode('utf-8')


def _decode(raw):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError('重复 JSON 字段')
            result[key] = value
        return result

    def reject(value):
        raise ValueError('非有限 JSON 数值')

    return json.loads(raw, object_pairs_hook=unique, parse_constant=reject)


def runtime_status():
    """Read-only probe. No image pulling, building, or host-execution fallback."""
    image = os.environ.get('WARGAME_AGENT_IMAGE', IMAGE_DEFAULT)
    result = {'available': False, 'reason': '', 'image': image}
    if not _IMAGE.fullmatch(image):
        return {**result, 'reason': '隔离镜像名称无效'}
    docker = _docker_binary()
    if not docker:
        return {**result, 'reason': '未安装 Docker；智能体必须在 Linux Docker 隔离环境执行'}
    try:
        info = subprocess.run([docker, 'info', '--format', '{{.OSType}}'], capture_output=True, timeout=8, check=False)
        if info.returncode != 0:
            return {**result, 'reason': 'Docker 服务尚未启动或当前用户无权访问'}
        if info.stdout.strip() != b'linux':
            return {**result, 'reason': '需要 Docker Linux 容器模式'}
        with _ORPHANS_LOCK:
            orphans = tuple(_ORPHANS)
        for name in orphans:
            check = subprocess.run([docker, 'ps', '--all', '--filter', 'name=^/' + name + '$', '--format', '{{.Names}}'],
                                   capture_output=True, timeout=8, check=False)
            if check.returncode != 0 or check.stdout.strip():
                return {**result, 'reason': '上次隔离容器未清理，已暂停新执行；请管理员清理 Docker 容器后重试'}
            with _ORPHANS_LOCK:
                _ORPHANS.discard(name)
        found = subprocess.run([docker, 'image', 'inspect', image, '--format', '{{.Id}}'],
                               capture_output=True, timeout=8, check=False)
        image_id = found.stdout.strip().decode('ascii', errors='replace')
        if found.returncode != 0 or not re.fullmatch(r'sha256:[a-f0-9]{64}', image_id):
            return {**result, 'reason': '缺少智能体隔离镜像，请先构建 docker/agent/Dockerfile'}
        return {**result, 'available': True, 'reason': '隔离环境可用', 'image_id': image_id}
    except (OSError, subprocess.SubprocessError):
        return {**result, 'reason': 'Docker 隔离环境检查失败或超时'}


async def _maybe(callback, *args):
    value = callback(*args)
    return await value if inspect.isawaitable(value) else value


def _messages(messages, *, public=False):
    if not isinstance(messages, list) or not messages or len(messages) > 256:
        raise ValueError('消息列表无效')
    allowed_roles = {'system', 'user'} if public else {'system', 'user', 'assistant'}
    for message in messages:
        if (not isinstance(message, dict) or set(message) != {'role', 'content'}
                or message['role'] not in allowed_roles):
            raise ValueError('消息字段无效；第一版不支持 function/tool 调用协议')
        content = message['content']
        if isinstance(content, str):
            continue
        if not isinstance(content, list) or not content or len(content) > 128:
            raise ValueError('消息内容无效')
        for part in content:
            if not isinstance(part, dict):
                raise ValueError('多模态内容无效')
            if part.get('type') == 'text' and set(part) == {'type', 'text'} and isinstance(part['text'], str):
                continue
            if part.get('type') != 'image_url' or set(part) != {'type', 'image_url'}:
                raise ValueError('多模态内容只支持文本及图片')
            image = part['image_url']
            if (not isinstance(image, dict) or set(image) - {'url', 'detail'} or not isinstance(image.get('url'), str)
                    or image.get('detail', 'auto') not in {'auto', 'low', 'high'}):
                raise ValueError('图片字段无效')
            match = re.fullmatch(r'data:image/(?:png|jpeg|webp);base64,([A-Za-z0-9+/=]+)', image['url'])
            if not match:
                raise ValueError('图片必须为本题的 base64 图片，不允许外部 URL')
            try:
                if not base64.b64decode(match[1], validate=True):
                    raise ValueError()
            except ValueError:
                raise ValueError('图片 base64 无效') from None
    return copy.deepcopy(messages)


def _request(request):
    if (not isinstance(request, dict) or set(request) != {'question_id', 'question_type', 'options', 'messages'}
            or not isinstance(request['question_id'], str)
            or not re.fullmatch(r'[A-Za-z0-9_.:-]{1,200}', request['question_id'])
            or request['question_type'] not in {'single_choice', 'multiple_choice'}
            or not isinstance(request['options'], list) or not request['options']
            or any(not isinstance(x, str) or not re.fullmatch('[A-H]', x) for x in request['options'])
            or len(set(request['options'])) != len(request['options'])):
        raise ValueError('智能体题目接口字段无效')
    if len(_encode(request)) > MAX_INPUT_BYTES:
        raise ValueError('题目与截图总大小超过 16 MiB')
    return {**request, 'messages': _messages(request['messages'], public=True)}


def _paths(package_path, rules_path):
    package, rules = Path(package_path), Path(rules_path)
    for path in (package, rules):
        if any(p.is_symlink() or (hasattr(p, 'is_junction') and p.is_junction()) for p in (path, *path.parents)):
            raise ValueError('隔离挂载路径不允许符号链接')
    package, rules = package.resolve(strict=True), rules.resolve(strict=True)
    if not package.is_dir() or not (package / 'agent.py').is_file() or not rules.is_file():
        raise ValueError('智能体目录或规则文件不存在')
    if any(',' in str(path) or '\n' in str(path) or '\r' in str(path) for path in (package, rules)):
        raise ValueError('隔离挂载路径不能包含逗号或换行')
    total = count = 0
    for item in package.rglob('*'):
        if item.is_symlink() or (hasattr(item, 'is_junction') and item.is_junction()):
            raise ValueError('智能体文件不能是链接')
        if item.is_file():
            total += item.stat().st_size
            count += 1
        elif not item.is_dir():
            raise ValueError('智能体包含不支持的文件类型')
        if count > 2048 or total > MAX_PACKAGE_BYTES:
            raise ValueError('智能体文件超过执行环境限制')
    return package, rules


def _rule_mounts(rules):
    files = [(rules, 'rules.md')]
    for name in ('manifest.json', 'chunks.jsonl'):
        source = rules.parent / name
        if source.is_symlink() or (hasattr(source, 'is_junction') and source.is_junction()):
            raise ValueError('规则辅助文件不能是链接')
        if source.exists():
            if not source.is_file():
                raise ValueError('规则辅助文件必须为普通文件')
            files.append((source, name))
    result = []
    for source, target in files:
        result.extend(['--mount', f'type=bind,src={source},dst=/rules/{target},readonly'])
    return result


def _payload(value, model):
    allowed = {'model', 'messages', 'temperature', 'max_tokens', 'stream'}
    if (not isinstance(value, dict) or set(value) - allowed or value.get('model') != model['model_id']
            or value.get('stream', False) is not False):
        raise ValueError('MODEL_REQUEST_UNSUPPORTED')
    if len(_encode(value)) > MAX_INPUT_BYTES:
        raise ValueError('MODEL_INPUT_LIMIT_16_MIB')
    messages = _messages(value.get('messages'))
    temperature = value.get('temperature', model.get('temperature', 0))
    tokens = value.get('max_tokens', model.get('max_tokens', 1024))
    if type(temperature) not in (int, float) or not math.isfinite(temperature) or not 0 <= temperature <= 2:
        raise ValueError('MODEL_TEMPERATURE_INVALID')
    if type(tokens) is not int or not 1 <= tokens <= model.get('max_tokens', 1024):
        raise ValueError('MODEL_OUTPUT_LIMIT')
    return messages, {**model, 'temperature': temperature, 'max_tokens': tokens}


async def _start_process(command):
    return await asyncio.create_subprocess_exec(*command, stdin=asyncio.subprocess.PIPE,
                                               stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
                                               limit=MAX_FRAME_BYTES + 1)


async def _remove_container(docker, name):
    process = None
    try:
        process = await asyncio.create_subprocess_exec(docker, 'rm', '--force', name,
                                                      stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
        return await asyncio.wait_for(process.wait(), 10) == 0
    except (OSError, asyncio.TimeoutError):
        if process is not None and process.returncode is None:
            try:
                process.kill()
            except ProcessLookupError:
                pass
            await process.wait()
        return False


async def _read_frame(process):
    raw = await process.stdout.readline()
    if not raw or not raw.endswith(b'\n') or len(raw) > MAX_FRAME_BYTES:
        raise ValueError('SANDBOX_PROTOCOL_ERROR')
    value = _decode(raw)
    if not isinstance(value, dict):
        raise ValueError('SANDBOX_PROTOCOL_ERROR')
    return value


async def _stderr_guard(process):
    total = 0
    while True:
        chunk = await process.stderr.read(4096)
        if not chunk:
            return
        total += len(chunk)
        if total > 65536:
            raise ValueError('SANDBOX_STDERR_LIMIT')


async def execute_package(package_path: Path, request: dict, rules_path: Path, model: dict,
                          model_client, max_calls: int, timeout: float, save_call, should_stop, *, image_id=None):
    started = time.monotonic()
    deadline = started + (timeout if type(timeout) in (int, float) else 0)
    records = []
    result = {'answer': None, 'status': 'infrastructure_error', 'calls': 0, 'elapsed_seconds': 0}
    process = read_task = stderr_task = call_task = None
    docker = name = None
    interruption = 'cancelled'

    def finish(status, detail=None, answer=None):
        result.update(status=status, answer=answer, calls=len(records), elapsed_seconds=time.monotonic() - started)
        if detail:
            result['error'] = detail
        return result

    async def send(value):
        process.stdin.write(_encode(value))
        await asyncio.wait_for(process.stdin.drain(), max(.001, deadline - time.monotonic()))

    async def persist(record):
        # Cancellation must not leave a durable "sending" row after the HTTP
        # request has completed. Await the short database callback to completion.
        write = asyncio.create_task(_maybe(save_call, copy.deepcopy(record)))
        try:
            await asyncio.shield(write)
        except asyncio.CancelledError:
            await write
            raise

    async def paid_call(identity, messages, configuration, record):
        call_started = time.monotonic()
        record['request_dispatched'] = True
        code, body = 502, {'error': {'code': 'MODEL_API_ERROR'}}
        client = model_client
        if isinstance(client, OpenAIClient):
            client = OpenAIClient(configuration, key=client.key, transport=client.transport)
        try:
            remaining = max(.001, deadline - time.monotonic())
            response = await asyncio.wait_for(client.complete(messages, remaining), remaining)
            if not isinstance(response, dict) or not isinstance(response.get('output'), str):
                raise ValueError('MODEL_RESPONSE_INVALID')
            output = response['output']
            if len(output.encode('utf-8')) > MAX_OUTPUT_BYTES:
                raise ValueError('MODEL_RESPONSE_TOO_LARGE')
            usage = response.get('usage') or {}
            usage = {k: v for k, v in usage.items() if k in {'prompt_tokens', 'completion_tokens', 'total_tokens'}
                     and type(v) is int and v >= 0} if isinstance(usage, dict) else {}
            complete_usage = {'prompt_tokens', 'completion_tokens'} <= set(usage)
            record.update(status='ok', output=output, usage=usage, usage_known=complete_usage,
                          usage_fields_known=sorted(usage))
            code, body = 200, {'choices': [{'message': {'role': 'assistant', 'content': output}, 'finish_reason': 'stop'}], 'usage': usage}
        except asyncio.CancelledError:
            record.update(status='timeout' if interruption == 'timeout' else 'api_error', cancelled=True,
                          usage_known=False, error='模型请求已取消，用量未知', interruption=interruption)
            raise
        except (asyncio.TimeoutError, httpx.TimeoutException):
            record.update(status='timeout', usage_known=False, error='模型请求超时，用量未知')
            code, body = 504, {'error': {'code': 'MODEL_TIMEOUT'}}
        except httpx.HTTPStatusError as exc:
            code = exc.response.status_code
            record.update(status='api_error', http_status=code, usage_known=False, error=f'API 返回 HTTP {code}')
            body = {'error': {'code': 'MODEL_HTTP_ERROR', 'http_status': code}}
        except Exception as exc:
            record.update(status='api_error', usage_known=False, error=f'API 请求失败 ({type(exc).__name__})')
        finally:
            record['elapsed_seconds'] = time.monotonic() - call_started
            await persist(record)
        return identity, code, body

    try:
        if (type(max_calls) is not int or not 1 <= max_calls <= 100 or type(timeout) not in (int, float)
                or not math.isfinite(timeout) or timeout <= 0):
            return finish('infrastructure_error', '智能体执行预算无效')
        try:
            public = _request(request)
            package, rules = _paths(package_path, rules_path)
            rule_mounts = _rule_mounts(rules)
        except ValueError as exc:
            return finish('infrastructure_error', str(exc))
        if await _maybe(should_stop):
            raise Stopped()
        capability = await asyncio.wait_for(asyncio.to_thread(runtime_status), max(.001, deadline - time.monotonic()))
        if not capability['available']:
            return finish('infrastructure_error', capability['reason'])
        if image_id is not None and (not isinstance(image_id, str) or not re.fullmatch(r'sha256:[a-f0-9]{64}', image_id)
                                     or image_id != capability.get('image_id')):
            return finish('infrastructure_error', '隔离镜像与冻结版本不一致，请重新预览并创建批次')
        docker = _docker_binary()
        if not docker:
            return finish('infrastructure_error', 'Docker 命令不可用')
        name = 'wargame-agent-' + uuid.uuid4().hex
        command = [docker, 'run', '--pull=never', '--name', name, '--interactive', '--network', 'none',
                   '--read-only', '--cap-drop', 'ALL', '--cap-add', 'SETUID', '--cap-add', 'SETGID', '--cap-add', 'KILL',
                   '--security-opt', 'no-new-privileges:true', '--pids-limit', '64', '--memory', '512m',
                   '--memory-swap', '512m', '--cpus', '1', '--ulimit', 'nofile=128:128', '--user', '0:0',
                   '--tmpfs', '/scratch:rw,nosuid,nodev,noexec,size=67108864,mode=1777',
                   '--mount', f'type=bind,src={package},dst=/submission,readonly',
                   *rule_mounts,
                   '--workdir', '/scratch', image_id or capability.get('image_id', capability['image']),
                   'python', '-I', '/opt/wargame/supervisor.py']
        process = await _start_process(command)
        await send({'type': 'start', 'request': public, 'model': model['model_id'], 'max_calls': max_calls,
                    'max_output_tokens': model.get('max_tokens', 1024),
                    'timeout': max(.001, deadline - time.monotonic())})
        read_task = asyncio.create_task(_read_frame(process))
        stderr_task = asyncio.create_task(_stderr_guard(process))
        identities = set()
        while True:
            if await _maybe(should_stop):
                interruption = 'stopped'
                raise Stopped()
            if time.monotonic() >= deadline:
                interruption = 'timeout'
                return finish('timeout', '智能体整题运行超时')
            pending = {read_task}
            if not stderr_task.done():
                pending.add(stderr_task)
            elif stderr_task.exception():
                return finish('infrastructure_error', '隔离进程日志超过限制')
            if call_task:
                pending.add(call_task)
            done, _ = await asyncio.wait(pending, timeout=min(.05, max(.001, deadline - time.monotonic())),
                                         return_when=asyncio.FIRST_COMPLETED)
            if call_task and call_task in done:
                identity, code, body = call_task.result()
                call_task = None
                await send({'type': 'model_response', 'id': identity, 'status': code, 'payload': body})
            if read_task not in done:
                continue
            frame = read_task.result()
            kind = frame.get('type')
            if kind == 'model_request':
                identity = frame.get('id')
                if type(identity) is not int or identity <= 0 or identity in identities or call_task:
                    return finish('infrastructure_error', '隔离模型请求协议错误')
                if len(identities) >= max_calls + 16:
                    return finish('invalid_output', '智能体网关请求过多，已停止执行 (MODEL_GATEWAY_REQUEST_LIMIT)')
                identities.add(identity)
                if len(records) >= max_calls:
                    result['budget_exhausted'] = True
                    await send({'type': 'model_response', 'id': identity, 'status': 429,
                                'payload': {'error': {'code': 'MODEL_CALL_LIMIT'}}})
                else:
                    try:
                        messages, configuration = _payload(frame.get('payload'), model)
                    except (ValueError, TypeError) as exc:
                        reason = str(exc) if re.fullmatch('[A-Z_0-9]{1,80}', str(exc)) else 'MODEL_REQUEST_INVALID'
                        await send({'type': 'model_response', 'id': identity, 'status': 400,
                                    'payload': {'error': {'code': reason}}})
                    else:
                        record = {'ordinal': len(records) + 1, 'status': 'sending', 'elapsed_seconds': 0,
                                  'output': '', 'usage': {}, 'usage_known': False, 'request_dispatched': False,
                                  'model_parameters': {key: configuration[key] for key in ('temperature', 'max_tokens')}}
                        records.append(record)
                        await persist(record)
                        call_task = asyncio.create_task(paid_call(identity, messages, configuration, record))
            elif kind == 'answer':
                if call_task or not isinstance(frame.get('text'), str):
                    return finish('invalid_output', '智能体输出协议错误')
                try:
                    value = _decode(frame['text'])
                    valid = (isinstance(value, dict) and set(value) == {'question_id', 'answer'}
                             and value['question_id'] == public['question_id'] and isinstance(value['answer'], str))
                except (ValueError, TypeError):
                    valid = False
                if not valid:
                    return finish('invalid_output', '智能体须返回匹配题号及字符串 answer')
                answer = parse_answer(value['answer'], public['question_type'], public['options'])
                result['output'] = value['answer']
                return finish('ok' if answer else 'invalid_output', answer=answer)
            elif kind == 'fatal':
                code = frame.get('code', '')
                status = 'timeout' if code == 'QUESTION_TIMEOUT' else 'invalid_output'
                if records and records[-1]['status'] in {'api_error', 'timeout'}:
                    status = records[-1]['status']
                return finish(status, '智能体执行失败 (' + (code if re.fullmatch('[A-Z_]{1,80}', str(code)) else 'PROTOCOL_ERROR') + ')')
            elif kind != 'started':
                return finish('infrastructure_error', '隔离进程协议错误')
            read_task = asyncio.create_task(_read_frame(process))
    except (Stopped, asyncio.CancelledError):
        raise
    except asyncio.TimeoutError:
        interruption = 'timeout'
        return finish('timeout', '智能体整题运行超时')
    except (OSError, ValueError, TypeError, KeyError, RecursionError, NotImplementedError) as exc:
        return finish('infrastructure_error', f'隔离执行失败 ({type(exc).__name__})')
    finally:
        tasks = [task for task in (call_task, read_task, stderr_task) if task is not None]
        for task in tasks:
            if not task.done():
                task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        for record in records:
            # A stop can arrive between persisting the reservation and the
            # newly created HTTP coroutine getting its first event-loop turn.
            if record['status'] == 'sending':
                record.update(status='timeout' if interruption == 'timeout' else 'api_error',
                              cancelled=True, usage_known=False, interruption=interruption,
                              error='模型请求被中断，用量未知')
                await persist(record)
        if name and docker:
            cleaned = await _remove_container(docker, name)
            if not cleaned:
                with _ORPHANS_LOCK:
                    _ORPHANS.add(name)
                result['cleanup_error'] = '隔离容器清理失败，请管理员检查 Docker'
                result.update(status='infrastructure_error', answer=None)
        if process and process.returncode is None:
            try:
                process.kill()
            except ProcessLookupError:
                pass
            await process.wait()
        result.update(calls=len(records), elapsed_seconds=time.monotonic() - started)


async def selftest_package(package_path: Path, rules_path: Path):
    """Runs the submitted entrypoint in Docker with a synthetic multimodal task.

    It tests the interface, not tactical correctness. No real provider is used.
    """
    png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC'
    request = {'question_id': 'agent_selftest', 'question_type': 'multiple_choice', 'options': ['A', 'B', 'C'],
               'messages': [{'role': 'system', 'content': '这是接口自检，请按题意作答。'},
                            {'role': 'user', 'content': [{'type': 'text', 'text': '这是合成多选题。正确选项为 A 和 C。仅返回 A,C。'},
                                                        {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + png}}]}]}
    records = []

    class MockClient:
        async def complete(self, messages, timeout):
            return {'output': 'A,C', 'usage': {'prompt_tokens': 0, 'completion_tokens': 0, 'total_tokens': 0}}

    result = await execute_package(package_path, request, rules_path,
                                   {'model_id': 'wargame-selftest', 'provider': 'mock', 'max_tokens': 1024, 'temperature': 0},
                                   MockClient(), 3, 60, records.append, lambda: False)
    ok = result['status'] == 'ok' and result['answer'] == ['A', 'C']
    return {'ok': ok, 'detail': '隔离多模态接口自检通过' if ok else result.get('error', '接口自检答案无效'),
            'paid_model_calls': 0, 'model_calls': result['calls'], 'result': result}
