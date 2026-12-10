"""Trusted host behavior with fake Docker pipes; real sandbox tests are opt-in."""
import asyncio
import copy
import json
import os
from pathlib import Path
import subprocess

import httpx
import pytest

from app.core.inference import Stopped
from app.core.model_client import OpenAIClient
from app.services import agent_runtime as runtime


MODEL = {'provider': 'openai', 'model_id': 'test-model', 'base_url': 'https://provider.invalid/v1',
         'max_tokens': 1024, 'temperature': 0}
REQUEST = {'question_id': 'q1', 'question_type': 'multiple_choice', 'options': ['A', 'B', 'C'],
           'messages': [{'role': 'system', 'content': 'Answer the question'},
                        {'role': 'user', 'content': [{'type': 'text', 'text': 'Choose A and C'},
                                                    {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,YQ=='}}]}]}


class FakeClient:
    def __init__(self, *, output='A,C', error=None, delay=0, usage=None):
        self.output, self.error, self.delay = output, error, delay
        self.usage = {'prompt_tokens': 12, 'completion_tokens': 2, 'total_tokens': 14} if usage is None else usage
        self.messages = []
        self.cancelled = False

    async def complete(self, messages, timeout):
        self.messages.append(copy.deepcopy(messages))
        try:
            await asyncio.sleep(self.delay)
        except asyncio.CancelledError:
            self.cancelled = True
            raise
        if self.error:
            raise self.error
        return {'output': self.output, 'usage': self.usage}


class FakeDocker:
    """Only emulates trusted wire frames; never executes submitted Python."""
    def __init__(self, requests=None, answer=None, final_frame=None, hang=False):
        self.requests = [dict(model='test-model', messages=copy.deepcopy(REQUEST['messages']))] if requests is None else requests
        self.answer = {'question_id': 'q1', 'answer': 'A,C'} if answer is None else answer
        self.final_frame, self.hang = final_frame, hang
        self.responses, self.commands, self.removals = [], [], []
        self.starts = []
        self.next = 0
        self.returncode = None
        self.stdout = asyncio.StreamReader()
        self.stderr = asyncio.StreamReader()
        self.stderr.feed_eof()
        self.stdin = self

    def frame(self, value):
        self.stdout.feed_data(runtime._encode(value))

    def advance(self):
        if self.hang:
            return
        if self.next < len(self.requests):
            self.next += 1
            self.frame({'type': 'model_request', 'id': self.next, 'payload': self.requests[self.next - 1]})
        else:
            self.frame(self.final_frame or {'type': 'answer', 'text': json.dumps(self.answer)})

    def write(self, raw):
        value = json.loads(raw)
        if value['type'] == 'start':
            self.starts.append(value)
            self.frame({'type': 'started'})
        else:
            self.responses.append(value)
        self.advance()

    async def drain(self):
        await asyncio.sleep(0)

    async def start(self, command):
        self.commands.append(command)
        return self

    async def remove(self, docker, name):
        self.removals.append((docker, name))
        return True

    def kill(self):
        self.returncode = -9

    async def wait(self):
        return self.returncode


@pytest.fixture
def files(tmp_path):
    package = tmp_path / 'package'
    package.mkdir()
    (package / 'agent.py').write_text('# Never run by unit tests\n', encoding='utf-8')
    rules = tmp_path / 'rules.md'
    rules.write_text('Public rules', encoding='utf-8')
    return package, rules


def patch_docker(monkeypatch, docker):
    monkeypatch.setattr(runtime, 'runtime_status', lambda: {'available': True, 'reason': '', 'image': 'test', 'image_id': 'sha256:' + 'a' * 64})
    monkeypatch.setattr(runtime.shutil, 'which', lambda _: 'docker')
    monkeypatch.setattr(runtime, '_start_process', docker.start)
    monkeypatch.setattr(runtime, '_remove_container', docker.remove)


def run_case(monkeypatch, files, *, client=None, docker_kwargs=None, request=None, calls=3, timeout=3, stop=None):
    async def execute():
        docker = FakeDocker(**(docker_kwargs or {}))
        patch_docker(monkeypatch, docker)
        records = []
        used_client = client or FakeClient()
        result = await runtime.execute_package(files[0], request or copy.deepcopy(REQUEST), files[1], MODEL,
                                               used_client, calls, timeout, records.append, stop or (lambda: False))
        return result, records, docker, used_client
    return asyncio.run(execute())


def test_multimodal_success_records_every_call_and_only_mounts_public_files(monkeypatch, files):
    result, records, docker, client = run_case(monkeypatch, files)
    assert result['status'] == 'ok' and result['answer'] == ['A', 'C'] and result['calls'] == 1
    assert [r['status'] for r in records] == ['sending', 'ok']
    assert records[-1]['usage_known'] and records[-1]['usage']['total_tokens'] == 14
    assert client.messages == [REQUEST['messages']]
    command = docker.commands[0]
    assert command[command.index('--network') + 1] == 'none'
    assert '--read-only' in command and 'no-new-privileges:true' in command
    assert sum('type=bind' in arg for arg in command) == 2
    assert all('readonly' in arg for arg in command if 'type=bind' in arg)
    assert 'provider.invalid' not in json.dumps(command + docker.starts)
    assert docker.starts[0]['max_calls'] == 3 and docker.starts[0]['max_output_tokens'] == 1024
    assert docker.removals


def test_host_enforces_call_budget_even_if_package_ignores_sdk(monkeypatch, files):
    payload = {'model': MODEL['model_id'], 'messages': REQUEST['messages']}
    result, records, docker, client = run_case(monkeypatch, files, calls=1, docker_kwargs={'requests': [payload, payload]})
    assert result['calls'] == len(client.messages) == 1 and result['budget_exhausted']
    assert len(records) == 2 and docker.responses[-1]['status'] == 429
    assert docker.responses[-1]['payload']['error']['code'] == 'MODEL_CALL_LIMIT'


def test_invalid_gateway_requests_have_separate_bounded_allowance(monkeypatch, files):
    invalid = {'model': 'wrong', 'messages': REQUEST['messages']}
    result, records, docker, client = run_case(monkeypatch, files, calls=1, docker_kwargs={'requests': [invalid] * 18})
    assert result['status'] == 'invalid_output' and 'MODEL_GATEWAY_REQUEST_LIMIT' in result['error']
    assert result['calls'] == 0 and records == [] and len(docker.responses) == 17


def test_frozen_image_change_is_rejected_before_any_execution(monkeypatch, files):
    async def execute():
        docker = FakeDocker()
        patch_docker(monkeypatch, docker)
        result = await runtime.execute_package(files[0], REQUEST, files[1], MODEL, FakeClient(), 1, 5,
                                               lambda record: None, lambda: False, image_id='sha256:' + 'b' * 64)
        assert result['status'] == 'infrastructure_error' and '冻结版本' in result['error']
        assert docker.commands == []
    asyncio.run(execute())


@pytest.mark.parametrize('patch', [{'model': 'another-model'}, {'max_tokens': 1025}, {'temperature': 9},
                                  {'stream': True}, {'tools': []}])
def test_host_rejects_model_payload_outside_contract(monkeypatch, files, patch):
    payload = {'model': MODEL['model_id'], 'messages': REQUEST['messages'], **patch}
    result, records, docker, client = run_case(monkeypatch, files, docker_kwargs={'requests': [payload]})
    assert result['calls'] == 0 and records == [] and client.messages == []
    assert docker.responses[0]['status'] == 400


@pytest.mark.parametrize('code', [402, 429])
def test_preserves_provider_http_status_without_silent_retry(monkeypatch, files, code):
    response = httpx.Response(code, request=httpx.Request('POST', 'https://provider.invalid/v1'))
    error = httpx.HTTPStatusError('private detail must not leak', request=response.request, response=response)
    result, records, docker, client = run_case(monkeypatch, files, client=FakeClient(error=error),
                                             docker_kwargs={'final_frame': {'type': 'fatal', 'code': 'PACKAGE_NONZERO_EXIT'}})
    assert result['status'] == 'api_error' and result['calls'] == 1
    assert records[-1]['http_status'] == docker.responses[0]['status'] == code
    assert not records[-1]['usage_known'] and records[-1]['usage'] == {}
    assert 'private detail' not in json.dumps([result, records, docker.responses])


def test_timeout_cancels_inflight_model_and_persists_unknown_usage(monkeypatch, files):
    client = FakeClient(delay=10)
    result, records, docker, _ = run_case(monkeypatch, files, client=client, timeout=.15)
    assert result['status'] == 'timeout' and result['answer'] is None and result['calls'] == 1
    assert client.cancelled and records[-1]['status'] == 'timeout'
    assert records[-1]['usage_known'] is False and records[-1]['usage'] == {}
    assert docker.removals


def test_stop_cancels_model_and_does_not_leave_sending_record(monkeypatch, files):
    async def execute():
        docker = FakeDocker()
        patch_docker(monkeypatch, docker)
        records, stopped = [], False
        client = FakeClient(delay=10)
        task = asyncio.create_task(runtime.execute_package(*files[:1], REQUEST, files[1], MODEL, client, 3, 10,
                                                           records.append, lambda: stopped))
        while not client.messages:
            await asyncio.sleep(.005)
        stopped = True
        with pytest.raises(Stopped):
            await task
        assert client.cancelled and records[-1]['status'] != 'sending'
        assert records[-1]['usage_known'] is False and records[-1]['interruption'] == 'stopped'
        assert docker.removals
    asyncio.run(execute())


def test_stop_immediately_after_reservation_finalizes_unsent_record(monkeypatch, files):
    async def execute():
        docker = FakeDocker()
        patch_docker(monkeypatch, docker)
        records = []
        stopped = False
        def save(record):
            nonlocal stopped
            records.append(record)
            if record['status'] == 'sending':
                stopped = True
        with pytest.raises(Stopped):
            await runtime.execute_package(files[0], REQUEST, files[1], MODEL, FakeClient(), 1, 10,
                                          save, lambda: stopped)
        assert records[-1]['status'] != 'sending' and records[-1]['usage_known'] is False
    asyncio.run(execute())


@pytest.mark.parametrize('answer', [{'question_id': 'wrong', 'answer': 'A,C'}, {'question_id': 'q1', 'answer': ['A', 'C']},
                                   {'question_id': 'q1', 'answer': 'A,D'}, {'question_id': 'q1', 'answer': 'A,A'},
                                   {'question_id': 'q1', 'answer': 'A,C', 'extra': 'field'}])
def test_answer_contract_and_existing_parser(monkeypatch, files, answer):
    result, *_ = run_case(monkeypatch, files, docker_kwargs={'requests': [], 'answer': answer})
    assert result['status'] == 'invalid_output' and result['answer'] is None


def test_empty_usage_is_unknown_not_reported_as_zero(monkeypatch, files):
    _, records, _, _ = run_case(monkeypatch, files, client=FakeClient(usage={}))
    assert records[-1]['usage'] == {} and records[-1]['usage_known'] is False


def test_partial_usage_kept_without_claiming_full_cost_is_known(monkeypatch, files):
    _, records, _, _ = run_case(monkeypatch, files, client=FakeClient(usage={'prompt_tokens': 12}))
    assert records[-1]['usage'] == {'prompt_tokens': 12} and records[-1]['usage_known'] is False
    assert records[-1]['usage_fields_known'] == ['prompt_tokens']


def test_only_approved_rule_siblings_are_mounted(monkeypatch, files):
    (files[1].parent / 'manifest.json').write_text('{}')
    (files[1].parent / 'chunks.jsonl').write_text('{}\n')
    (files[1].parent / 'private.db').write_text('not mounted')
    _, _, docker, _ = run_case(monkeypatch, files)
    command = docker.commands[0]
    assert sum('type=bind' in arg for arg in command) == 4
    assert any('dst=/rules/manifest.json,readonly' in arg for arg in command)
    assert any('dst=/rules/chunks.jsonl,readonly' in arg for arg in command)
    assert not any('private.db' in arg for arg in command)


def test_input_size_limit_is_explained_and_no_docker_is_started(monkeypatch, files):
    monkeypatch.setattr(runtime, 'MAX_INPUT_BYTES', 100)
    result, records, docker, _ = run_case(monkeypatch, files)
    assert result['status'] == 'infrastructure_error' and '16 MiB' in result['error']
    assert docker.commands == [] and records == []


def test_external_image_urls_rejected_before_execution(monkeypatch, files):
    request = copy.deepcopy(REQUEST)
    request['messages'][1]['content'][1]['image_url']['url'] = 'https://private.invalid/image'
    result, _, docker, _ = run_case(monkeypatch, files, request=request)
    assert result['status'] == 'infrastructure_error' and '外部 URL' in result['error']
    assert docker.commands == []


def test_output_limit_fatal_does_not_become_success(monkeypatch, files):
    result, *_ = run_case(monkeypatch, files, docker_kwargs={'requests': [], 'final_frame': {'type': 'fatal', 'code': 'OUTPUT_LIMIT'}})
    assert result['status'] == 'invalid_output'


def test_missing_docker_has_explicit_status_and_never_executes_python(monkeypatch):
    monkeypatch.setattr(runtime, '_docker_binary', lambda: None)
    monkeypatch.setattr(runtime.subprocess, 'run', lambda *args, **kwargs: pytest.fail('No command expected'))
    result = runtime.runtime_status()
    assert not result['available'] and 'Docker' in result['reason']


def test_finds_new_per_user_docker_without_updated_path(monkeypatch, tmp_path):
    monkeypatch.setattr(runtime.shutil, 'which', lambda _: None)
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path))
    candidate = tmp_path / 'Programs/DockerDesktop/resources/bin/docker.exe'
    candidate.parent.mkdir(parents=True)
    candidate.write_bytes(b'')
    assert runtime._docker_binary() == str(candidate)


def test_cleanup_failure_quarantines_future_execution_until_container_gone(monkeypatch, files):
    async def execute():
        docker = FakeDocker(requests=[])
        patch_docker(monkeypatch, docker)
        async def failed_remove(*args):
            return False
        monkeypatch.setattr(runtime, '_remove_container', failed_remove)
        monkeypatch.setattr(runtime, '_ORPHANS', set())
        result = await runtime.execute_package(files[0], REQUEST, files[1], MODEL, FakeClient(), 1, 5,
                                               lambda record: None, lambda: False)
        assert result['status'] == 'infrastructure_error' and result['answer'] is None
        assert result['cleanup_error'] and len(runtime._ORPHANS) == 1
    asyncio.run(execute())


def test_quarantine_clears_only_after_docker_confirms_orphan_is_absent(monkeypatch):
    monkeypatch.setattr(runtime, '_ORPHANS', {'wargame-agent-test'})
    monkeypatch.setattr(runtime, '_docker_binary', lambda: 'docker')
    alive = True
    def command(args, **kwargs):
        if args[1] == 'info':
            output = b'linux'
        elif args[1] == 'ps':
            output = b'wargame-agent-test' if alive else b''
        else:
            output = ('sha256:' + 'b' * 64).encode()
        return subprocess.CompletedProcess(args, 0, output, b'')
    monkeypatch.setattr(runtime.subprocess, 'run', command)
    assert not runtime.runtime_status()['available'] and runtime._ORPHANS
    alive = False
    assert runtime.runtime_status()['available'] and not runtime._ORPHANS


@pytest.mark.parametrize('linux,found,reason', [(False, True, 'Linux'), (True, False, '镜像'), (True, True, '可用')])
def test_runtime_status_checks_daemon_mode_and_pinned_image(monkeypatch, linux, found, reason):
    monkeypatch.setattr(runtime.shutil, 'which', lambda _: 'docker')
    def command(args, **kwargs):
        if args[1] == 'info':
            return subprocess.CompletedProcess(args, 0, b'linux' if linux else b'windows', b'')
        return subprocess.CompletedProcess(args, 0 if found else 1, ('sha256:' + 'b' * 64).encode() if found else b'', b'')
    monkeypatch.setattr(runtime.subprocess, 'run', command)
    result = runtime.runtime_status()
    assert reason in result['reason'] and result['available'] == (linux and found)


def test_openai_adapter_applies_bounded_overrides_without_mutating_shared_model(monkeypatch, files):
    captured = []
    def transport(request):
        captured.append(json.loads(request.content))
        return httpx.Response(200, json={'choices': [{'message': {'content': 'A,C'}}], 'usage': {}})
    client = OpenAIClient(dict(MODEL), key='test-not-a-real-key', transport=httpx.MockTransport(transport))
    payload = {'model': MODEL['model_id'], 'messages': REQUEST['messages'], 'temperature': .7, 'max_tokens': 500}
    result, *_ = run_case(monkeypatch, files, client=client, docker_kwargs={'requests': [payload]})
    assert result['status'] == 'ok' and captured[0]['temperature'] == .7 and captured[0]['max_tokens'] == 500
    assert client.model == MODEL


def test_executions_can_overlap_without_global_single_worker(monkeypatch, files):
    async def execute():
        clients, processes = [], []
        monkeypatch.setattr(runtime, 'runtime_status', lambda: {'available': True, 'reason': '', 'image': 'test'})
        monkeypatch.setattr(runtime.shutil, 'which', lambda _: 'docker')
        async def start(command):
            process = FakeDocker()
            processes.append(process)
            return process
        async def remove(*args):
            return True
        monkeypatch.setattr(runtime, '_start_process', start)
        monkeypatch.setattr(runtime, '_remove_container', remove)
        entered = 0
        all_entered = asyncio.Event()
        class Client:
            async def complete(self, messages, timeout):
                nonlocal entered
                entered += 1
                if entered == 16:
                    all_entered.set()
                await asyncio.wait_for(all_entered.wait(), 2)
                return {'output': 'A,C', 'usage': {}}
        results = await asyncio.gather(*(runtime.execute_package(files[0], REQUEST, files[1], MODEL, Client(), 1, 4,
                                                                 lambda record: None, lambda: False) for _ in range(16)))
        assert entered == 16 and all(result['status'] == 'ok' for result in results)
    asyncio.run(execute())


@pytest.mark.skipif(os.environ.get('WARGAME_TEST_DOCKER') != '1', reason='Set WARGAME_TEST_DOCKER=1 for real Linux Docker')
def test_real_docker_gateway_and_sandbox_selftest(files):
    if not runtime.runtime_status()['available']:
        pytest.fail(runtime.runtime_status()['reason'])
    (files[0] / 'agent.py').write_text('''import json, os, pathlib, sys, urllib.request
assert os.getuid() == 65534
assert next(line.split(':', 1)[1].strip() for line in pathlib.Path('/proc/self/status').read_text().splitlines() if line.startswith('CapEff:')) == '0000000000000000'
question = json.load(sys.stdin)
assert question['question_type'] == 'multiple_choice'
assert any(x['type'] == 'image_url' for x in question['messages'][-1]['content'])
assert pathlib.Path(os.environ['WARGAME_RULES_PATH']).read_text() == 'Public rules'
try:
    pathlib.Path('/submission/forbidden').write_text('x')
except OSError:
    pass
else:
    raise AssertionError('submission is writable')
payload = {'model': os.environ['WARGAME_MODEL_NAME'], 'messages': question['messages'], 'max_tokens': int(os.environ['WARGAME_MAX_OUTPUT_TOKENS'])}
request = urllib.request.Request(os.environ['WARGAME_MODEL_BASE_URL'] + '/chat/completions', data=json.dumps(payload).encode(), headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + os.environ['WARGAME_ACCESS_TOKEN']})
with urllib.request.urlopen(request, timeout=10) as response:
    answer = json.load(response)['choices'][0]['message']['content']
print(json.dumps({'question_id': question['question_id'], 'answer': answer}))
''', encoding='utf-8')
    result = asyncio.run(runtime.selftest_package(*files))
    assert result['ok'], result
    assert result['paid_model_calls'] == 0 and result['model_calls'] == 1


@pytest.mark.skipif(os.environ.get('WARGAME_TEST_DOCKER') != '1', reason='Set WARGAME_TEST_DOCKER=1 for real Linux Docker')
def test_real_docker_supervisor_can_kill_unprivileged_output_flood(files):
    if not runtime.runtime_status()['available']:
        pytest.fail(runtime.runtime_status()['reason'])
    (files[0] / 'agent.py').write_text('''import json, sys, time
json.load(sys.stdin)
sys.stdout.write('x' * (2 * 1024 * 1024))
sys.stdout.flush()
time.sleep(30)
''', encoding='utf-8')
    result = asyncio.run(runtime.execute_package(files[0], REQUEST, files[1], MODEL, FakeClient(), 1, 20,
                                                 lambda record: None, lambda: False))
    assert result['status'] == 'invalid_output' and 'OUTPUT_LIMIT' in result['error'], result
    assert result['calls'] == 0
