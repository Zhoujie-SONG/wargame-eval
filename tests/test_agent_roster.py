"""Agent roster metadata/readiness; synthetic records and a mocked runtime only."""
import hashlib
import json

import pytest

from app import db as database
from app.db import db, dumps
from app.services import agent_runtime, competition_status, submissions


@pytest.fixture
def roster_store(tmp_path, monkeypatch):
    monkeypatch.setattr(database, 'HOME', tmp_path / 'data')
    database.init_db()
    monkeypatch.setattr(competition_status, '_dataset', lambda: {
        'key': 'dataset', 'state': 'done', 'message': '题库与截图就绪', 'missing': [], 'checks': []})
    monkeypatch.setattr(competition_status, '_current_batch', lambda: None)
    monkeypatch.setattr(agent_runtime, 'runtime_status', lambda: {
        'available': True, 'reason': '隔离环境可用', 'image': 'test-only-image'})


def seed(identity, *, agent=False, selftest='passed', display_name='测试程序', prompt=True,
         model=True, credential=True, manifest=None):
    model_id, prompt_id, package_id = 'model-' + identity, 'prompt-' + identity, 'pkg-' + identity
    with db() as conn:
        conn.execute('INSERT INTO teams VALUES(?,?)', (identity, '队伍 ' + identity))
        if model:
            body = {'name': '测试模型', 'model_id': 'model-api-id', 'provider': 'openai',
                    'base_url': 'https://example.invalid/v1', 'api_key_env': '', 'is_aggregator': False}
            conn.execute('INSERT INTO models VALUES(?,?,?)',
                         (model_id, dumps(body), 'encrypted-fixture-secret' if credential else None))
        if prompt:
            conn.execute('INSERT INTO prompts VALUES(?,?)',
                         (prompt_id, dumps({'name': '测试Prompt', 'version': 'p-v1', 'system': 'private-prompt-text'})))
        conn.execute('INSERT INTO submissions VALUES(?,?,?,?,?,?,?,?)',
                     (identity, identity, 'v1', '队伍 ' + identity, model_id, prompt_id,
                      'fixture-fingerprint', '2026-11-03T00:00:00+00:00'))
        if agent:
            manifest = manifest if manifest is not None else dumps({'name': 'code-' + identity, 'display_name': display_name})
            conn.execute('INSERT INTO agent_packages(id,sha256,manifest,created_at,selftest_status,selftest_detail) VALUES(?,?,?,?,?,?)',
                         (package_id, hashlib.sha256(identity.encode()).hexdigest(), manifest,
                          '2026-11-03T00:00:00+00:00', selftest, ''))
            conn.execute('INSERT INTO agent_submission_links(submission_id,package_id) VALUES(?,?)', (identity, package_id))
    return identity


def select(*identities):
    with db() as conn:
        conn.execute("INSERT INTO organizer_state(key,body) VALUES('official_roster',?) "
                     "ON CONFLICT(key) DO UPDATE SET body=excluded.body", (dumps(list(identities)),))


def step(data, name):
    return next(item for item in data['steps'] if item['key'] == name)


def test_roster_metadata_identifies_agent_without_requiring_placeholder_prompt(roster_store):
    seed('old-prompt')
    seed('agent', agent=True, prompt=False)
    by_id = {row['id']: row for row in submissions.list_submissions()}
    agent = by_id['agent']
    assert agent['submission_type'] == 'agent' and agent['available'] is True
    assert agent['agent_package_id'] == 'pkg-agent'
    assert agent['package_name'] == '测试程序'
    assert agent['package_sha256'] == hashlib.sha256(b'agent').hexdigest()
    assert agent['selftest_status'] == 'passed'
    old = by_id['old-prompt']
    assert old['submission_type'] == 'prompt' and old['available'] is True
    assert old['prompt_version'] == 'p-v1'
    assert old['package_name'] is None and old['package_sha256'] is None and old['selftest_status'] is None
    assert 'encrypted-fixture-secret' not in json.dumps(by_id)
    assert 'private-prompt-text' not in json.dumps(by_id)


def test_manifest_name_fallback_and_corruption_fail_closed(roster_store):
    seed('named', agent=True, display_name='')
    seed('broken', agent=True, manifest='not-json')
    seed('array', agent=True, manifest='[]')
    by_id = {row['id']: row for row in submissions.list_submissions()}
    assert by_id['named']['package_name'] == 'code-named'
    for identity in ('broken', 'array'):
        assert by_id[identity]['submission_type'] == 'agent'
        assert by_id[identity]['available'] is False


@pytest.mark.parametrize('selftest', ['', 'not_run', 'failed'])
def test_agent_selftest_must_pass_before_formal_start(roster_store, selftest):
    seed('a', agent=True, selftest=selftest)
    select('a')
    data = competition_status.compute()
    assert step(data, 'submissions')['state'] == 'blocked'
    assert any('尚未通过离线自检' in message and '队伍 a' in message
               for message in step(data, 'submissions')['missing'])
    assert step(data, 'batches')['state'] == 'blocked'


def test_unavailable_runtime_blocks_only_selected_agent(roster_store, monkeypatch):
    seed('a', agent=True)
    seed('legacy')
    runtime_calls = []

    def unavailable():
        runtime_calls.append(True)
        return {'available': False, 'reason': '未安装 Docker'}

    monkeypatch.setattr(agent_runtime, 'runtime_status', unavailable)
    select('a')
    data = competition_status.compute()
    assert step(data, 'batches')['state'] == 'blocked'
    assert any('未安装 Docker' in message for message in step(data, 'submissions')['missing'])
    assert len(runtime_calls) == 1
    select('legacy')
    data = competition_status.compute()
    assert step(data, 'submissions')['state'] == 'done'
    assert step(data, 'batches')['state'] == 'todo'
    assert len(runtime_calls) == 1


def test_three_legacy_prompt_teams_keep_working_without_runtime_probe(roster_store, monkeypatch):
    for identity in ('original', 'strong', 'simple'):
        seed(identity)
    select('original', 'strong', 'simple')

    def forbidden_probe():
        pytest.fail('Prompt-only roster must not probe Docker')

    monkeypatch.setattr(agent_runtime, 'runtime_status', forbidden_probe)
    data = competition_status.compute()
    assert step(data, 'submissions')['state'] == 'done'
    assert step(data, 'submissions')['missing'] == []
    assert step(data, 'batches')['state'] == 'todo'
    assert all(row['submission_type'] == 'prompt' for row in submissions.list_submissions())


def test_agent_roster_with_passed_selftest_and_runtime_is_ready(roster_store):
    seed('a', agent=True, prompt=False)
    seed('b', agent=True)
    select('a', 'b')
    data = competition_status.compute()
    assert step(data, 'submissions')['state'] == 'done'
    assert step(data, 'submissions')['missing'] == []
    assert step(data, 'batches')['state'] == 'todo'
    checks = step(data, 'submissions')['checks']
    assert any('均已通过离线自检' in check['text'] for check in checks)
    assert any('Docker 隔离环境可用' in check['text'] for check in checks)


def test_runtime_probe_error_is_a_controlled_blocker(roster_store, monkeypatch):
    seed('a', agent=True)
    select('a')

    def broken():
        raise RuntimeError('sensitive host output')

    monkeypatch.setattr(agent_runtime, 'runtime_status', broken)
    data = competition_status.compute()
    assert step(data, 'batches')['state'] == 'blocked'
    assert any('Docker 隔离环境检查失败' in message for message in step(data, 'submissions')['missing'])
    assert 'sensitive host output' not in json.dumps(data)


def test_missing_model_or_credentials_still_blocks_agent_roster(roster_store):
    seed('no-model', agent=True, model=False)
    seed('no-key', agent=True, credential=False)
    select('no-model', 'no-key')
    data = competition_status.compute()
    missing = step(data, 'submissions')['missing']
    assert any('模型或参赛程序缺失' in message and 'no-model' in message for message in missing)
    assert any('未提供凭据' in message and 'no-key' in message for message in missing)
    assert step(data, 'batches')['state'] == 'blocked'


def test_prompt_and_agent_rosters_must_be_separate(roster_store):
    seed('prompt')
    seed('agent', agent=True)
    select('prompt', 'agent')
    data = competition_status.compute()
    assert step(data, 'batches')['state'] == 'blocked'
    assert any('不能混在同一批次' in message for message in step(data, 'submissions')['missing'])
