"""Replaceable keyword retrieval using only Python's standard library."""
from collections import Counter
import json
import math
from pathlib import Path
import re


def terms(text):
    result = re.findall(r'[a-z0-9_]+', text.lower())
    for span in re.findall(r'[\u3400-\u9fff]+', text):
        result.extend(span[index:index + 2] for index in range(len(span) - 1))
        if len(span) == 1:
            result.append(span)
    return Counter(result)


def load_chunks(rules_path):
    path = Path(rules_path)
    if not path.is_file():
        raise ValueError('Official rules resource is not available')
    index = path.with_name('chunks.jsonl')
    if index.is_file():
        rows = [json.loads(line) for line in index.read_text(encoding='utf-8').splitlines() if line.strip()]
        if any(not isinstance(row.get('text'), str) or not row.get('rule_id') for row in rows):
            raise ValueError('Official rule index is invalid')
        return rows
    # A raw-only resource remains usable. Participants may replace this fallback.
    text = path.read_text(encoding='utf-8')
    return [{'rule_id': 'RAW-' + str(index + 1), 'text': block,
             'section_path': [], 'source_file': path.name}
            for index, block in enumerate(re.split(r'\n\s*\n', text)) if block.strip()]


def retrieve(query, chunks, top_k=4, max_characters=5000):
    if top_k < 1 or max_characters < 1:
        return []
    query_terms = terms(query)
    documents = [terms(' '.join(row.get('section_path', [])) + '\n' + row['text']) for row in chunks]
    frequency = Counter(term for doc in documents for term in doc)
    scored = []
    for row, document in zip(chunks, documents):
        score = sum((1 + math.log(document[term])) * math.log(1 + len(chunks) / frequency[term])
                    for term in query_terms if term in document)
        if score > 0:
            scored.append((score / math.sqrt(max(1, sum(document.values()))), row))
    scored.sort(key=lambda value: (-value[0], value[1]['rule_id']))
    chosen, used = [], 0
    for _, row in scored:
        # Never truncate a rule/table mid-row to fit the prompt budget.
        if used + len(row['text']) > max_characters:
            continue
        chosen.append(row)
        used += len(row['text'])
        if len(chosen) == top_k:
            break
    return chosen
