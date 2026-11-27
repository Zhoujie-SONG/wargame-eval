"""The distributed agent must run locally without paid model calls or private data."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
import time
import zipfile

import pytest

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE = ROOT / 'submission'
RULES = ROOT / 'official_resources' / 'rules'
sys.path.insert(0, str(TEMPLATE / 'src'))

from participant import solver
from participant.retriever import retrieve, load_chunks
from participant.tools import normalize_answer, validate_request
from runtime.agent.client import ModelClient, BudgetExceeded, ModelGatewayError


def load_script(name):
    spec = importlib.util.spec_from_file_location('template_' + name, ROOT / 'scripts' / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


builder = load_script('build_submission')
rule_builder = load_script('prepare_rules')


def request():
    return {'question_id': 'public-001', 'question_type': 'single_choice', 'options': ['A', 'B'],
            'messages': [{'role': 'system', 'content': 'Keep the public question.'},
                         {'role': 'user', 'content': [
                             {'type': 'text', 'text': '查看截图中的图例。A. 甲 B. 乙'},
                             {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,AA==', 'detail': 'high'}}]}]}


def test_official_rule_source_and_index_are_reproducible_and_lossless():
    source = (ROOT / '推演规则_完整纯文本_Final.md').read_bytes()
    assert (RULES / 'rules.md').read_bytes() == source
    manifest = json.loads((RULES / 'manifest.json').read_text(encoding='utf-8'))
    encoded = (RULES / 'chunks.jsonl').read_bytes()
    assert hashlib.sha256(source).hexdigest() == manifest['source_sha256']
    assert hashlib.sha256(encoded).hexdigest() == manifest['chunks_sha256']
    rows = [json.loads(line) for line in encoded.decode('utf-8').splitlines()]
    assert rows == rule_builder.semantic_chunks(source.decode('utf-8'))
    assert len(rows) == manifest['chunk_count'] == len({row['rule_id'] for row in rows})
    lines = source.decode('utf-8').splitlines()
    covered = set()
    for row in rows:
        assert row['text'] == '\n'.join(lines[row['line_start'] - 1:row['line_end']]).rstrip('\r\n')
        covered.update(range(row['line_start'], row['line_end'] + 1))
    assert all(index in covered for index, line in enumerate(lines, 1)
               if 7 <= index <= 617 and line.strip())
    assert any('.U' in row['rule_id'] for row in rows)  # Preserve unnumbered subheadings.
    assert any('\t\t' in row['text'] for row in rows)  # Empty cells were not filled with zero.


def test_keyword_retrieval_is_bounded_and_never_truncates_table_content():
    rows = [{'rule_id': 'R1', 'section_path': ['图例'], 'text': '图例颜色表示公开类别。'},
            {'rule_id': 'R2', 'section_path': ['其他'], 'text': '文字说明其他信息。'},
            {'rule_id': 'R3', 'section_path': [], 'text': '图例颜色\t图例颜色\n' * 100}]
    chosen = retrieve('图例颜色', rows, top_k=2, max_characters=40)
    assert [row['rule_id'] for row in chosen] == ['R1']
    assert retrieve('完全无关查询xyz', rows) == []
    assert retrieve('图例', rows, top_k=0) == []


def test_raw_rules_without_prebuilt_index_remain_usable(tmp_path):
    raw = tmp_path / 'rules.md'
    raw.write_text('第一段图例内容。\n\n第二段公开说明。', encoding='utf-8')
    assert len(load_chunks(raw)) == 2
    assert retrieve('图例', load_chunks(raw))[0]['text'] == '第一段图例内容。'


def test_preparation_preserves_original_multimodal_input_and_uses_public_examples(tmp_path):
    rules = tmp_path / 'rules.md'
    rules.write_text('图例颜色表示类别。', encoding='utf-8')
    examples = tmp_path / 'examples.json'
    examples.write_text(json.dumps([{'question': '公开示例Q', 'answer': 'B'}], ensure_ascii=False), encoding='utf-8')
    value = request()
    before = copy.deepcopy(value)
    prepared = solver.prepare_messages(value, rules, examples)
    assert value == before
    user = next(row for row in prepared if row['role'] == 'user')
    assert user['content'][:2] == before['messages'][1]['content']
    assert '图例颜色表示类别' in user['content'][2]['text']
    assert '公开示例Q' in user['content'][2]['text']
    assert before['messages'][0] in prepared


@pytest.mark.parametrize('raw,kind,allowed,expected', [
    ('A', 'single_choice', ['A','B'], 'A'),
    ('C,A', 'multiple_choice', ['A','B','C'], 'A,C'),
    ('{"answer":["C","A"]}', 'multiple_choice', ['A','B','C'], 'A,C'),
])
def test_answer_normalization_preserves_explicit_valid_choices(raw, kind, allowed, expected):
    assert normalize_answer(raw, kind, allowed) == expected


@pytest.mark.parametrize('raw,kind', [
    ('答案大概是 A，因为……', 'single_choice'), ('A,A', 'multiple_choice'),
    ('A,B', 'single_choice'), ('Z', 'multiple_choice'),
    ('{"answer":"A","explanation":"other"}', 'single_choice'),
    ('', 'single_choice'),
])
def test_invalid_answers_are_rejected_instead_of_guessed(raw, kind):
    with pytest.raises(ValueError):
        normalize_answer(raw, kind, ['A','B'])


def test_request_rejects_private_or_unknown_fields():
    value = request()
    validate_request(value)
    value['gt_answer'] = ['A']
    with pytest.raises(ValueError):
        validate_request(value)


def test_gateway_preserves_images_and_enforces_output_and_call_budgets():
    with builder.mock_gateway('B') as mock:
        client = ModelClient(mock['url'], 'approved-model', mock['token'], 1, 12, 5)
        with pytest.raises(BudgetExceeded):
            client.complete(request()['messages'], max_tokens=13)
        assert client.calls == 0
        result = client.complete(request()['messages'], max_tokens=12)
        assert result == {'output': 'B', 'usage': {'prompt_tokens': 100, 'completion_tokens': 1, 'total_tokens': 101}}
        sent = mock['requests'][0]
        assert sent['messages'] == request()['messages']
        assert sent['model'] == 'approved-model' and sent['max_tokens'] == 12 and sent['stream'] is False
        with pytest.raises(BudgetExceeded):
            client.complete(request()['messages'])
        assert len(mock['requests']) == 1


def test_gateway_failure_is_not_retried_and_does_not_leak_token():
    with builder.mock_gateway('A') as mock:
        client = ModelClient(mock['url'], 'approved', 'wrong-private-token', 1, 12, 5)
        with pytest.raises(ModelGatewayError, match='HTTP 403') as caught:
            client.complete(request()['messages'])
        assert 'wrong-private-token' not in str(caught.value)
        assert client.calls == 1 and mock['requests'] == []
        with pytest.raises(BudgetExceeded):
            client.complete(request()['messages'])


def test_gateway_deadline_prevents_a_request():
    with builder.mock_gateway('A') as mock:
        client = ModelClient(mock['url'], 'approved', mock['token'])
        client.deadline = time.monotonic() - 1
        with pytest.raises(BudgetExceeded, match='deadline'):
            client.complete(request()['messages'])
        assert mock['requests'] == []


def test_default_solver_uses_one_model_call_and_empty_examples(monkeypatch):
    monkeypatch.setenv('WARGAME_RULES_PATH', str(RULES/'rules.md'))
    assert json.loads((TEMPLATE/'resources/examples.json').read_text(encoding='utf-8')) == []
    with builder.mock_gateway('B') as mock:
        client = ModelClient(mock['url'], 'approved', mock['token'], max_calls=1)
        assert solver.solve(request(), client, TEMPLATE) == 'B'
        assert len(mock['requests']) == 1


def test_distributed_template_runs_in_a_fresh_temporary_directory_without_external_calls():
    result = builder.local_mock()
    assert result['ok'] and result['mock_calls'] == 1 and result['external_api_calls'] == 0
    assert result['max_calls'] == 3


@pytest.mark.parametrize('calls', [0, 2, 3])
def test_local_mock_accepts_valid_zero_and_multi_call_strategies(tmp_path, calls):
    import shutil
    target = tmp_path / 'submission'
    shutil.copytree(TEMPLATE, target)
    (target/'src/participant/solver.py').write_text(
        'def solve(request, client, package_root):\n'
        f'    for _ in range({calls}):\n'
        "        client.complete(request['messages'])\n"
        "    return 'A'\n", encoding='utf-8')
    result = builder.local_mock(target, max_calls=3)
    assert result['ok'] and result['mock_calls'] == calls and result['external_api_calls'] == 0


def test_mock_gateway_enforces_budget_independently_of_modified_sdk():
    with builder.mock_gateway(max_calls=1) as mock:
        client = ModelClient(mock['url'], 'approved', mock['token'], max_calls=100)
        assert client.complete(request()['messages'])['output'] == 'A'
        with pytest.raises(ModelGatewayError, match='HTTP 429'):
            client.complete(request()['messages'])
        assert len(mock['requests']) == 1 and mock['rejected_requests'] == 1


def test_local_mock_reports_over_budget_even_if_strategy_catches_gateway_error(tmp_path):
    import shutil
    target = tmp_path / 'submission'
    shutil.copytree(TEMPLATE, target)
    (target/'src/participant/solver.py').write_text(
        'def solve(request, client, package_root):\n'
        '    client.max_calls = 100\n'
        '    for _ in range(2):\n'
        '        try:\n'
        "            client.complete(request['messages'])\n"
        '        except Exception:\n'
        '            pass\n'
        "    return 'A'\n", encoding='utf-8')
    with pytest.raises(RuntimeError, match='exceeded'):
        builder.local_mock(target, max_calls=1)


@pytest.mark.parametrize('cap', [0, 101, True, 2.5])
def test_local_mock_rejects_invalid_call_budget(cap):
    with pytest.raises(ValueError, match='budget'):
        builder.local_mock(max_calls=cap)


def test_zip_has_canonical_root_and_excludes_official_rules_and_private_files(tmp_path):
    output = builder.build(output=tmp_path/'submission.zip')
    with zipfile.ZipFile(output) as archive:
        names = archive.namelist()
        assert 'agent.json' in names and 'agent.py' in names
        assert 'resources/examples.json' in names
        assert not any(name.startswith('submission/') or '__pycache__' in name for name in names)
        assert not any('rules.md' in name or name.endswith('.sqlite') or '.env' in name for name in names)
        assert json.loads(archive.read('agent.json'))['protocol_version'] == 'wargame_qa_agent_v1'


def test_builder_refuses_output_inside_package_and_installable_dependencies(tmp_path):
    with pytest.raises(ValueError, match='outside'):
        builder.build(output=TEMPLATE/'bad.zip')
    import shutil
    target = tmp_path/'submission'
    shutil.copytree(TEMPLATE, target)
    (target/'requirements.lock').write_text('unknown-library==1.0\n', encoding='utf-8')
    with pytest.raises(ValueError, match='dependencies'):
        builder.package_files(target)
