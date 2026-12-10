"""Synthetic agent run integration: no Docker, private dataset, or paid API calls."""
import base64
import copy
import hashlib
import json
from pathlib import Path

import pytest

from app.core.inference import Stopped
from app.core.security import encrypt
from app.db import db, dumps
from app.schemas import BatchConfig, PromptConfig, RunConfig
from app.services import agent_packages, agent_runtime, competition, runs


@pytest.fixture
def agent_setup(client, monkeypatch, tmp_path):
    raw = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=')
    image_id = hashlib.sha256(raw).hexdigest()
    (runs.HOME / 'images' / image_id).write_bytes(raw)
    cfg = copy.deepcopy(runs.settings())
    cfg['dataset']['expected_counts'] = dict.fromkeys(('L2_main', 'L3_main', 'L1_sub', 'L2_sub'), 1)
    cfg['competition'].update(max_calls_per_question=3, timeout_per_question_seconds=20)
    monkeypatch.setattr(runs, 'settings', lambda: copy.deepcopy(cfg))
    monkeypatch.setattr(competition, 'settings', lambda: copy.deepcopy(cfg))
    with db() as c:
        c.execute('INSERT INTO images VALUES(?,?,1)', (image_id, 'image/png'))
        c.execute('INSERT INTO image_map VALUES(?,?,?)', ('PRIVATE_REPLAY', 0, image_id))
        for index, dim in enumerate(cfg['dataset']['expected_counts']):
            level, role = dim.split('_')
            q = dict(question_id=f'q-{index}', parent_id=None, replay_id='PRIVATE_REPLAY', image_step=0,
                     level=level, role=role, input_text='Select the visible option. A: first; B: second.',
                     question_type='single_choice', options={'A': 'first', 'B': 'second'}, gt_answer=['A'],
                     reference_text='PRIVATE_REFERENCE', sample_id='PRIVATE_SAMPLE', annotation='PRIVATE_ANNOTATION')
            c.execute('INSERT INTO questions VALUES(?,?,?,?,?,?,?)',
                      (q['question_id'], None, q['replay_id'], 0, level, role, dumps(q)))
        c.execute('UPDATE prompts SET body=? WHERE id=?',
                  (dumps({'version': 'old-prompt', 'system': 'PRIVATE_PROMPT', 'initial': 'PRIVATE_INITIAL'}), 'default'))
        model = dict(name='Synthetic platform model', provider='openai', model_id='fixture-model',
                     base_url='https://never-called.invalid/v1', max_tokens=128, temperature=0, is_aggregator=False)
        c.execute('INSERT INTO models VALUES(?,?,?)', ('platform', dumps(model), encrypt('fixture-not-a-real-key')))
        for i in range(1, 4):
            c.execute('INSERT INTO teams VALUES(?,?)', (f'team-{i}', f'Team {i}'))
            c.execute('INSERT INTO submissions VALUES(?,?,?,?,?,?,?,?)',
                      (f'sub-{i}', f'team-{i}', '1.0', f'Team {i}', 'platform', 'default', f'fp-{i}', runs.now()))
            if i < 3:
                c.execute('INSERT INTO agent_packages(id,sha256,manifest,created_at,selftest_status) VALUES(?,?,?,?,?)',
                          (f'pkg-{i}', str(i) * 64, dumps({'name': f'team-{i}'}), runs.now(), 'passed'))
                c.execute('INSERT INTO agent_submission_links VALUES(?,?)', (f'sub-{i}', f'pkg-{i}'))
    frozen = {
        f'pkg-{i}': dict(id=f'pkg-{i}', name=f'team-{i}', display_name=f'Team {i}', version='1.0',
                        sha256=str(i) * 64, protocol_version=runs.AGENT_PROTOCOL, rules_version='wargame-rules-v1',
                        rules_sha256='r' * 64, rules_resources_sha256='c' * 64, image_id='sha256:' + 'd' * 64,
                        package_path=str(tmp_path / f'PRIVATE_PACKAGE_{i}'),
                        rules_path=str(tmp_path / 'PRIVATE_RULES' / 'rules.md')) for i in (1, 2)}
    freezes, validations = [], []

    def freeze(identity, require_selftest=True):
        freezes.append((identity, require_selftest))
        return copy.deepcopy(frozen[identity])

    monkeypatch.setattr(agent_packages, 'freeze_package', freeze)
    monkeypatch.setattr(agent_packages, 'validate_frozen', lambda value: validations.append(copy.deepcopy(value)))
    # Even accidental use of the ordinary model path cannot leave this process.
    class LocalModel:
        async def complete(self, *args):
            raise AssertionError('Agent integration must call the mocked package runtime')
    monkeypatch.setattr(runs, 'make_client', lambda *args: LocalModel())
    return dict(client=client, frozen=frozen, freezes=freezes, validations=validations,
                raw=raw, image_id=image_id, config=cfg)


def run_config(**changes):
    value = dict(name='Agent fixture', model_id='mock-demo', prompt_id='default', mode='agent',
                 agent_package_id='pkg-1', calls=2)
    value.update(changes)
    return RunConfig(**value)


def batch_config(**changes):
    value = dict(request_key='agent-batch-request', name='Agent batch', submission_ids=['sub-1', 'sub-2'],
                 mode='agent', calls=2)
    value.update(changes)
    return BatchConfig(**value)


@pytest.mark.parametrize('changes,message', [
    ({'agent_package_id': None}, '必须选择'),
    ({'early_stop': True}, '不支持'),
    ({'mode': 'single_pass'}, '仅智能体'),
])
def test_run_mode_package_admission(agent_setup, changes, message):
    with pytest.raises(ValueError, match=message):
        runs.prepare_run(run_config(**changes))
    assert not agent_setup['freezes']


def test_prompt_schema_does_not_accept_agent_mode():
    with pytest.raises(ValueError):
        PromptConfig(name='Prompt', default_mode='agent')


@pytest.mark.parametrize('reason', ['参赛程序须先通过离线自检', 'Docker 隔离环境不可用'])
def test_package_admission_failure_creates_no_run(agent_setup, monkeypatch, reason):
    def unavailable(*args, **kwargs):
        assert kwargs['require_selftest'] is True
        raise ValueError(reason)
    monkeypatch.setattr(agent_packages, 'freeze_package', unavailable)
    with pytest.raises(ValueError, match=reason):
        runs.create_run(run_config())
    with db() as c:
        assert c.execute('SELECT COUNT(*) FROM runs').fetchone()[0] == 0


def test_freezes_package_and_compares_shared_resources(agent_setup):
    a, _ = runs.prepare_run(run_config())
    b, _ = runs.prepare_run(run_config(agent_package_id='pkg-2'))
    assert agent_setup['freezes'] == [('pkg-1', True), ('pkg-2', True)]
    assert a['agent_package']['sha256'] != b['agent_package']['sha256']
    assert a['cohort'] == b['cohort']
    agent_setup['frozen']['pkg-1']['rules_sha256'] = 'changed-rules'
    changed, _ = runs.prepare_run(run_config())
    assert changed['cohort'] != a['cohort']
    assert a['agent_package']['rules_sha256'] == 'r' * 64
    prompt, _ = runs.prepare_run(run_config(mode='single_pass', agent_package_id=None))
    assert 'agent_package' not in prompt and prompt['cohort'] != a['cohort']


@pytest.mark.parametrize('field', ['rules_resources_sha256', 'image_id'])
def test_derived_rules_and_runtime_image_define_comparison_cohort(agent_setup, field):
    original, _ = runs.prepare_run(run_config())
    agent_setup['frozen']['pkg-1'][field] = 'new-version'
    changed, _ = runs.prepare_run(run_config())
    assert changed['cohort'] != original['cohort']


def test_agent_execution_preserves_images_hides_private_fields_and_accounts(agent_setup, monkeypatch):
    requests = []

    async def execute(**kwargs):
        request = kwargs['request']
        requests.append(copy.deepcopy(request))
        assert isinstance(kwargs['package_path'], Path) and isinstance(kwargs['rules_path'], Path)
        assert kwargs['max_calls'] == 2 and kwargs['timeout'] == 20
        assert kwargs['image_id'] == 'sha256:' + 'd' * 64
        assert kwargs['model']['provider'] == 'mock'
        assert not await kwargs['should_stop']()
        await kwargs['save_call']({'ordinal': 1, 'status': 'ok', 'output': 'A',
                                  'usage': {'prompt_tokens': 7, 'completion_tokens': 1, 'total_tokens': 8}})
        return dict(answer=['A'], status='ok', calls=1, elapsed_seconds=.01)

    monkeypatch.setattr(agent_runtime, 'execute_package', execute)
    rid = runs.create_run(run_config())
    agent_setup['client'].portal.call(runs.runner.execute, rid)
    assert len(agent_setup['validations']) == 1 and len(requests) == 4
    for request in requests:
        assert set(request) == {'question_id', 'question_type', 'options', 'messages'}
        assert request['options'] == ['A', 'B']
        assert request['question_type'] == 'single_choice'
        assert [m['role'] for m in request['messages']] == ['user']
        content = request['messages'][0]['content']
        assert content[0]['text'].startswith('Select the visible option.')
        assert base64.b64decode(content[1]['image_url']['url'].split(',', 1)[1]) == agent_setup['raw']
        assert 'PRIVATE_' not in dumps(request)
        assert 'gt_answer' not in dumps(request)
    full, light = runs.report(rid), runs.report(rid, False)
    assert light == {k: v for k, v in full.items() if k not in ('results', 'calls')}
    assert full['status'] == 'completed' and full['completed'] == 4 and full['overall_accuracy'] == 1
    assert full['actual_calls'] == 4 and full['planned_calls'] == 8 and full['external_api_calls'] == 0
    assert full['token_usage']['total_tokens'] == 32 and full['prompt_version'] is None
    assert full['agent_package']['sha256'] == '1' * 64
    assert full['agent_package']['rules_resources_sha256'] == 'c' * 64
    assert full['agent_package']['image_id'] == 'sha256:' + 'd' * 64
    assert 'package_path' not in dumps(full) and 'rules_path' not in dumps(full) and 'PRIVATE_' not in dumps(full)


def test_frozen_validation_failure_never_executes(agent_setup, monkeypatch):
    def changed(snapshot):
        raise ValueError('冻结文件已改变')
    monkeypatch.setattr(agent_packages, 'validate_frozen', changed)
    async def forbidden(**kwargs):
        raise AssertionError('must not run')
    monkeypatch.setattr(agent_runtime, 'execute_package', forbidden)
    rid = runs.create_run(run_config())
    agent_setup['client'].portal.call(runs.runner.guarded, rid)
    result = runs.report(rid)
    assert result['status'] == 'infrastructure_error' and result['actual_calls'] == 0 and result['completed'] == 0


def test_agent_stop_has_no_invented_result(agent_setup, monkeypatch):
    rid = runs.create_run(run_config())
    async def stopped(**kwargs):
        with db() as c:
            c.execute('UPDATE runs SET stop=1 WHERE id=?', (rid,))
        raise Stopped()
    monkeypatch.setattr(agent_runtime, 'execute_package', stopped)
    agent_setup['client'].portal.call(runs.runner.execute, rid)
    result = runs.report(rid)
    assert result['status'] == 'stopped' and result['actual_calls'] == 0 and result['results'] == []


@pytest.mark.parametrize('changes,message', [
    ({'submission_ids': ['sub-1', 'sub-3']}, '不能混合'),
    ({'mode': 'single_pass', 'calls': 1}, '须使用'),
    ({'submission_ids': ['sub-3']}, '须使用'),
    ({'early_stop': True}, '提前结束'),
])
def test_batch_rejects_incompatible_modes_before_freezing(agent_setup, changes, message):
    with pytest.raises(ValueError, match=message):
        competition.preview_batch(batch_config(**changes))
    assert not agent_setup['freezes']


def test_batch_maps_each_package_freezes_and_rechecks_before_start(agent_setup, monkeypatch):
    plans, summary = competition.preview_batch(batch_config())
    assert [b['agent_package']['id'] for _, b, _ in plans] == ['pkg-1', 'pkg-2']
    assert len({b['cohort'] for _, b, _ in plans}) == 1
    assert summary['max_external_requests'] == 16 and summary['questions_per_team'] == 4
    assert [item['agent_package']['sha256'] for item in summary['items']] == ['1' * 64, '2' * 64]
    assert [item['submission_type'] for item in summary['items']] == ['agent', 'agent']
    assert [item['package_name'] for item in summary['items']] == ['Team 1', 'Team 2']
    assert [item['package_sha256'] for item in summary['items']] == ['1' * 64, '2' * 64]
    assert 'package_path' not in dumps(summary) and 'rules_path' not in dumps(summary)
    bid = competition.create_batch(batch_config(), summary['fingerprint'])
    queued = []
    monkeypatch.setattr(competition.runner, 'enqueue_many', lambda ids: queued.extend(ids))
    def changed(snapshot):
        if snapshot['id'] == 'pkg-2':
            raise ValueError('冻结规则已改变')
    monkeypatch.setattr(agent_packages, 'validate_frozen', changed)
    with pytest.raises(ValueError, match='冻结规则已改变'):
        competition.start_batch(bid, confirm_official=True)
    before = competition.get_batch(bid)
    assert not queued and not before['started'] and all(r['status'] == 'draft' for r in before['runs'])
    checked = []
    monkeypatch.setattr(agent_packages, 'validate_frozen', lambda snapshot: checked.append(snapshot['id']))
    assert competition.start_batch(bid, confirm_official=True)['started']
    assert set(checked) == {'pkg-1', 'pkg-2'} and len(queued) == 2
    assert not competition.start_batch(bid, confirm_official=True)['started']
    assert len(queued) == 2
