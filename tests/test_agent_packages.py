import asyncio
import io
import json
from pathlib import Path
import stat
import zipfile

import pytest

from app.db import db
from app.services import agent_packages as packages


def bundle(extra=None, manifest=None, lock=b'# standard library only\n', wrapped=False):
    values = {'agent.json': json.dumps(manifest or {
        'protocol_version': packages.PROTOCOL, 'name': 'test_team', 'version': '1.0',
        'runtime': 'wargame-python-v1', 'entrypoint': ['python', '-u', 'agent.py'],
        'dependency_lock': 'requirements.lock', 'display_name': '测试队伍'}).encode(),
        'agent.py': b'raise RuntimeError("never execute during upload")', 'requirements.lock': lock}
    values.update(extra or {})
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        for name, raw in values.items():
            member = zipfile.ZipInfo(('submission/' if wrapped else '') + name)
            member.filename = ('submission/' if wrapped else '') + name
            z.writestr(member, raw)
    return out.getvalue()


@pytest.fixture
def runtime(monkeypatch):
    monkeypatch.setattr(packages.agent_runtime, 'runtime_status', lambda: {
        'available': True, 'image': 'wargame-agent-python:v1', 'image_id': 'sha256:' + 'a' * 64, 'reason': 'ok'})
    async def fake(*args):
        return {'ok': True, 'detail': 'mock only'}
    monkeypatch.setattr(packages.agent_runtime, 'selftest_package', fake)


@pytest.mark.parametrize('path', ['../outside.py', '/absolute.py', 'src/../agent.py', 'src/evil:stream.py',
    'src/CON.py', 'src/a./foo.py', 'src\\escape.py', 'src/a b.py', '.env', 'resources/private.dll'])
def test_zip_rejects_unsafe_paths(path):
    with pytest.raises(ValueError):
        packages.validate_zip(bundle({path: b'bad'}))


def test_zip_rejects_case_aliases_and_conflicts():
    for extra in ({'src/Foo.py': b'', 'src/foo.py': b''}, {'src/a.py': b'', 'src/a.py/b.py': b''}):
        with pytest.raises(ValueError):
            packages.validate_zip(bundle(extra))


def test_zip_rejects_links_dependencies_and_duplicate_manifest():
    out = io.BytesIO(bundle())
    with zipfile.ZipFile(out, 'a') as z:
        member = zipfile.ZipInfo('src/link.py')
        member.external_attr = (stat.S_IFLNK | 0o777) << 16
        z.writestr(member, '/outside')
    for raw in (out.getvalue(), bundle(lock=b'requests==2.0'), bundle({'agent.json': b'{"name":"a","name":"b"}'})):
        with pytest.raises(ValueError):
            packages.validate_zip(raw)


def test_upload_never_executes_and_deduplicates(client):
    raw = bundle(wrapped=True)
    first = client.post('/api/agent-packages/upload', files={'file': ('submission.zip', raw)})
    assert first.status_code == 200, first.text
    second = client.post('/api/agent-packages/upload', files={'file': ('submission.zip', raw)})
    assert first.json()['id'] == second.json()['id']
    assert first.json()['selftest_status'] == 'not_run'
    assert client.get('/api/agent-packages').json()['packages'][0]['submission_id'] is None
    assert 'package_path' not in first.text


def test_template_and_rules_downloads(client):
    raw = client.get('/api/agent-packages/template.zip').content
    manifest, files = packages.validate_zip(raw)
    assert 'src/participant/solver.py' in files
    assert manifest['rules_version'] == packages.rules_info()['version']
    rules = client.get('/api/agent-packages/rules.zip')
    with zipfile.ZipFile(io.BytesIO(rules.content)) as z:
        assert set(z.namelist()) == {'rules.md', 'manifest.json', 'chunks.jsonl'}
    kit = client.get('/api/agent-packages/developer-kit.zip')
    with zipfile.ZipFile(io.BytesIO(kit.content)) as z:
        assert {'submission/agent.py', 'scripts/build_submission.py', 'official_resources/rules/rules.md'} <= set(z.namelist())
        assert not any(name.startswith(('app/', 'data/', 'config/')) for name in z.namelist())


def test_unavailable_environment_does_not_run_or_register(client, monkeypatch):
    identity = packages.upload(bundle())['id']
    monkeypatch.setattr(packages.agent_runtime, 'runtime_status', lambda: {'available': False, 'reason': 'Docker unavailable', 'image': 'test'})
    assert client.post(f'/api/agent-packages/{identity}/selftest').status_code == 400
    assert client.post(f'/api/agent-packages/{identity}/register', json={'model_id': 'mock-demo'}).status_code == 400
    assert packages._row(identity)['selftest_status'] == 'not_run'


def test_freeze_tamper_and_frozen_rules_survive_source_version_change(client, runtime):
    identity = packages.upload(bundle())['id']
    assert client.post(f'/api/agent-packages/{identity}/selftest').json()['ok']
    frozen = packages.freeze_package(identity)
    packages.validate_frozen(frozen)
    path = Path(frozen['package_path']) / 'agent.py'
    path.write_text('print("modified")')
    with pytest.raises(ValueError, match='改变'):
        packages.validate_frozen(frozen)
    with pytest.raises(ValueError, match='改变'):
        packages.freeze_package(identity)


def test_registration_is_idempotent_and_never_calls_model(client, runtime):
    identity = packages.upload(bundle())['id']
    assert client.post(f'/api/agent-packages/{identity}/register', json={'model_id': 'mock-demo'}).status_code == 400
    assert client.post(f'/api/agent-packages/{identity}/selftest').json()['paid_model_calls'] == 0
    assert client.post(f'/api/agent-packages/{identity}/register', json={'model_id': 'mock-demo'}).status_code == 400
    created = client.post('/api/models', json={'name': 'test-only', 'provider': 'openai', 'base_url': 'https://example.com/v1',
        'model_id': 'test-only', 'api_key': 'unused-test-token', 'is_aggregator': False})
    assert created.status_code == 200, created.text
    model_id = created.json()['id']
    first = client.post(f'/api/agent-packages/{identity}/register', json={'model_id': model_id})
    assert first.status_code == 200, first.text
    again = client.post(f'/api/agent-packages/{identity}/register', json={'model_id': model_id})
    assert first.json()['submission_id'] == again.json()['submission_id']
    assert again.json()['duplicate']
    assert client.post(f'/api/agent-packages/{identity}/register', json={'model_id': 'different'}).status_code == 400
    with db() as c:
        assert c.execute('SELECT COUNT(*) FROM runs').fetchone()[0] == 0
        assert c.execute('SELECT COUNT(*) FROM calls').fetchone()[0] == 0


def test_failed_selftest_stays_unregistered(client, runtime, monkeypatch):
    identity = packages.upload(bundle())['id']
    async def fail(*args):
        return {'ok': False, 'detail': '<script>do not reflect arbitrary output</script>'}
    monkeypatch.setattr(packages.agent_runtime, 'selftest_package', fail)
    result = client.post(f'/api/agent-packages/{identity}/selftest')
    assert not result.json()['ok'] and '<script>' not in result.text
    assert packages._row(identity)['selftest_status'] == 'failed'


def test_concurrent_selftest_blocked(client, runtime):
    identity = packages.upload(bundle())['id']
    packages._selftests.add(identity)
    try:
        assert client.post(f'/api/agent-packages/{identity}/selftest').status_code == 400
    finally:
        packages._selftests.discard(identity)


def test_selftest_frozen_to_image(client, runtime, monkeypatch):
    identity = packages.upload(bundle())['id']
    assert client.post(f'/api/agent-packages/{identity}/selftest').json()['ok']
    monkeypatch.setattr(packages.agent_runtime, 'runtime_status', lambda: {
        'available': True, 'image': 'wargame-agent-python:v1', 'image_id': 'sha256:' + 'b' * 64, 'reason': 'ok'})
    with pytest.raises(ValueError, match='重新'):
        packages.freeze_package(identity)
