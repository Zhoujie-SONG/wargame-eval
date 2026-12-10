"""Replace this strategy while keeping agent.py's public input/output contract."""
import copy
import json
import os
from pathlib import Path

from . import prompts
from .retriever import load_chunks, retrieve
from .tools import normalize_answer, public_text


def prepare_messages(request, rules_path, examples_path=None):
    messages = copy.deepcopy(request['messages'])
    evidence = retrieve(public_text(messages), load_chunks(rules_path),
                        prompts.MAX_RULE_CHUNKS, prompts.MAX_RULE_CHARACTERS)
    context = []
    if evidence:
        context.append('以下是通用规则资料，不是题目答案；仅在适用时参考。\n' + '\n\n'.join(
            '[' + row['rule_id'] + '] ' + row['text'] for row in evidence))
    if examples_path and Path(examples_path).is_file():
        examples = json.loads(Path(examples_path).read_text(encoding='utf-8'))
        if not isinstance(examples, list):
            raise ValueError('Examples resource must be a list')
        selected = examples[:prompts.MAX_EXAMPLES]
        if any(not isinstance(row, dict) or not isinstance(row.get('question'), str)
               or not isinstance(row.get('answer'), str) for row in selected):
            raise ValueError('Invalid public example resource')
        if selected:
            context.append('公开开发集参考示例（不代表本题答案）：\n' + '\n'.join(
                row['question'] + '\n参考答案：' + row['answer'] for row in selected))
    context.append('本题允许选项：' + ','.join(request['options']) + '。'
                   + ('只选一个选项。' if request['question_type'] == 'single_choice' else '可选择多个选项。'))
    for message in reversed(messages):
        if message['role'] == 'user':
            addition = '\n\n'.join(context)
            if isinstance(message['content'], str):
                message['content'] += '\n\n' + addition
            else:
                message['content'].append({'type': 'text', 'text': addition})
            break
    else:
        raise ValueError('Public request has no user message')
    messages.insert(0, {'role': 'system', 'content': prompts.SYSTEM_PROMPT})
    return messages


def solve(request, client, package_root):
    rules_path = os.environ.get('WARGAME_RULES_PATH')
    if not rules_path:
        raise ValueError('Official rules path is missing')
    messages = prepare_messages(request, rules_path, Path(package_root) / 'resources' / 'examples.json')
    result = client.complete(messages)
    return normalize_answer(result['output'], request['question_type'], request['options'])
