"""Build the official read-only rule resource without rewriting its contents."""
import hashlib
import json
from pathlib import Path
import re
import shutil

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / '推演规则_完整纯文本_Final.md'
TARGET = ROOT / 'official_resources' / 'rules'
VERSION = 'wargame-rules-v1'


def semantic_chunks(text):
    lines = text.splitlines()
    chapter, section, section_name, subtitle = '', '', '', ''
    sub_index = 0
    chapter_index, start, current_id = 0, None, None
    chunks, paths = [], []

    def finish(end):
        if start is None:
            return
        # Preserve source whitespace, including empty table cells separated by tabs.
        value = '\n'.join(lines[start - 1:end]).rstrip('\r\n')
        if value.strip():
            chunks.append({'rule_id': current_id, 'section_path': list(paths),
                           'text': value, 'source_file': 'rules.md',
                           'line_start': start, 'line_end': end})

    in_source = False
    for position, line in enumerate(lines, 1):
        stripped = line.strip()
        if stripped == '```text':
            in_source = True
            continue
        if stripped == '```' and in_source:
            finish(position - 1)
            start = None
            break
        if not in_source:
            continue
        is_chapter = re.match(r'^[一二三四五六七八九十]+、', stripped) or stripped == '附录'
        is_section = re.match(r'^(\d+(?:\.\d+)*)(?:[ \u3000]*)([\u3400-\u9fff].*)$', stripped) if '\t' not in line else None
        is_clause = re.match(r'^([a-z])\.\s+', stripped)
        next_line = next((value.strip() for value in lines[position:] if value.strip()), '')
        is_subtitle = (bool(section) and not is_chapter and not is_section and not is_clause
                       and '\t' not in line and 0 < len(stripped) < 32
                       and re.match(r'^a\.\s+', next_line))
        if is_chapter or is_section or is_clause or is_subtitle:
            finish(position - 1)
            start = position
            if is_chapter:
                chapter_index += 1
                chapter, section, section_name, subtitle = stripped, '', '', ''
                sub_index = 0
                current_id = f'R{chapter_index:02d}'
                paths = [chapter]
            elif is_section:
                section, section_name = is_section.group(1), stripped
                subtitle, sub_index = '', 0
                current_id = f'R{chapter_index:02d}.S{section}'
                paths = [chapter, section_name]
            elif is_subtitle:
                sub_index += 1
                subtitle = stripped
                current_id = f'R{chapter_index:02d}.S{section}.U{sub_index:02d}'
                paths = [chapter, section_name, subtitle]
            else:
                middle = f'.U{sub_index:02d}' if subtitle else ''
                current_id = f'R{chapter_index:02d}.S{section}{middle}.{is_clause.group(1)}'
                paths = [chapter, section_name] + ([subtitle] if subtitle else []) + [is_clause.group(1)]
        elif start is None and stripped:
            start = position
            current_id = f'R{chapter_index:02d}.intro'
            paths = [chapter] if chapter else []
    if start is not None:
        finish(len(lines))
    if len({row['rule_id'] for row in chunks}) != len(chunks):
        raise ValueError('Duplicate semantic rule IDs; inspect source numbering')
    return chunks


def build_resources():
    raw = SOURCE.read_bytes()
    text = raw.decode('utf-8')
    chunks = semantic_chunks(text)
    TARGET.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(SOURCE, TARGET / 'rules.md')
    encoded = ''.join(json.dumps(row, ensure_ascii=False, sort_keys=True) + '\n' for row in chunks).encode('utf-8')
    (TARGET / 'chunks.jsonl').write_bytes(encoded)
    manifest = {
        'schema_version': 'wargame_rules_manifest_v1', 'rules_version': VERSION,
        'source_file': 'rules.md', 'original_filename': SOURCE.name,
        'source_sha256': hashlib.sha256(raw).hexdigest(), 'source_bytes': len(raw),
        'chunks_file': 'chunks.jsonl', 'chunks_sha256': hashlib.sha256(encoded).hexdigest(),
        'chunk_count': len(chunks),
        'notes': ['原文逐字节保留；检索片段按章、小节和字母条款编号切分，并保留源行号。',
                  '表格保留原始制表符和空白，尚未生成经人工核验的结构化裁决表。',
                  '原文引用的 adjudication_tables_v1.1.json 与图示未随资料提供；运行不依赖这些缺失附件。'],
    }
    (TARGET / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    return manifest


if __name__ == '__main__':
    print(json.dumps(build_resources(), ensure_ascii=False, indent=2))
