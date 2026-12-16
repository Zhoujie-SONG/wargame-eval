"""Public score summaries. The website opens only the publication database, read-only."""
import json
import re
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from app.core.scorer import WEIGHTS, score_counts
from app.settings import HOME


STORE = HOME / 'published' / 'results.sqlite'
LABELS = ('id', 'team', 'version', 'model', 'group', 'kind', 'completed_at')


def normalize(record):
    if not isinstance(record, dict) or set(record) != {*LABELS, 'dimensions'}:
        raise ValueError('每条成绩须包含 id、team、version、model、group、kind、completed_at 和 dimensions。')
    public = {}
    for key in LABELS:
        value = record[key]
        if not isinstance(value, str) or not value.strip() or len(value) > 250 or not value.isprintable():
            raise ValueError(f'{key} 必须是 1–250 个可打印字符。')
        public[key] = value.strip()
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,127}', public['id']):
        raise ValueError('id 仅接受 1–128 个英文字母、数字、点、下划线或短横线，以字母或数字开头。')
    if public['kind'] not in ('official', 'test', 'mock'):
        raise ValueError('kind 应为 official、test 或 mock。')
    try:
        instant = datetime.fromisoformat(public['completed_at'].replace('Z', '+00:00'))
    except ValueError:
        raise ValueError('completed_at 应为带时区的 ISO 8601 时间。') from None
    if instant.tzinfo is None:
        raise ValueError('completed_at 须包含时区，例如 +08:00。')
    public['completed_at'] = instant.astimezone(timezone.utc).isoformat()
    dims = record['dimensions']
    if not isinstance(dims, dict) or set(dims) != set(WEIGHTS):
        raise ValueError('dimensions 应包含 L2_main、L3_main、L1_sub 和 L2_sub 四项。')
    counts = {}
    for key in WEIGHTS:
        item = dims[key]
        if not isinstance(item, dict) or set(item) != {'correct', 'total'}:
            raise ValueError(f'{key} 须提供 correct 和 total 两个整数。')
        correct, total = item['correct'], item['total']
        if type(correct) is not int or type(total) is not int or not 0 <= correct <= total <= 2**53 - 1:
            raise ValueError(f'{key} 答对数和题数不合法。')
        counts[key] = {'total': total, 'correct': correct, 'completed': total}
    total = sum(item['total'] for item in counts.values())
    if not total:
        raise ValueError('评测总题数应大于零。')
    score = score_counts(counts)
    public.update(total=total, score=score['weighted_score'], overall_accuracy=score['overall_accuracy'],
                  dimensions={key: {k: v[k] for k in ('total', 'correct', 'accuracy')}
                              for key, v in score['dimensions'].items()})
    return public


def read_results(store=None):
    target = Path(store) if store is not None else STORE
    if not target.is_file():
        return []
    with closing(sqlite3.connect(target.resolve().as_uri() + '?mode=ro', uri=True)) as db:
        db.execute('BEGIN')
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='published_results'").fetchone():
            return []
        # Reading a pre-timestamp database must stay read-only, even before the
        # first new publication. Completion time is not a publication time.
        columns = {row[1] for row in db.execute('PRAGMA table_info(published_results)')}
        query = ('SELECT body, published_at FROM published_results' if 'published_at' in columns
                 else 'SELECT body, NULL FROM published_results')
        rows = [dict(normalize(json.loads(body)), published_at=published_at)
                for body, published_at in db.execute(query)]
    return sorted(rows, key=lambda row: (row['completed_at'], row['id']), reverse=True)


def read_website_results():
    """Use a separate, optional demo store only before the first publication."""
    rows = read_results()
    if rows:
        return rows
    return [row for row in read_results(STORE.with_name('demo.sqlite'))
            if row['kind'] == 'mock' and row['group'] == '模拟演示' and row['id'].startswith('demo-')]


def publish(records, source, store=None):
    """Validate before opening the store, then commit a whole publication in one transaction."""
    by_id = {}
    for record in records:
        result_id = normalize(record)['id']
        if result_id in by_id:
            raise ValueError(f'同一个文件中重复出现成绩 ID {result_id}。')
        by_id[result_id] = json.dumps(record, ensure_ascii=False, sort_keys=True)
    if not by_id:
        return 0
    target = Path(store) if store is not None else STORE
    target.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(target, timeout=15)) as db, db:
        db.execute('BEGIN IMMEDIATE')
        db.execute('CREATE TABLE IF NOT EXISTS published_results (id TEXT PRIMARY KEY, source TEXT NOT NULL, body TEXT NOT NULL)')
        columns = {row[1] for row in db.execute('PRAGMA table_info(published_results)')}
        if 'published_at' not in columns:
            db.execute('ALTER TABLE published_results ADD COLUMN published_at TEXT')
        published_at = datetime.now(timezone.utc).isoformat()
        for result_id, body in by_id.items():
            old = db.execute('SELECT source FROM published_results WHERE id=?', (result_id,)).fetchone()
            if old and old[0] != source:
                raise ValueError(f'成绩 ID {result_id} 已被另一来源使用。')
            db.execute('''INSERT INTO published_results (id,source,body,published_at)
                          VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE
                          SET body=excluded.body, published_at=excluded.published_at
                          WHERE published_results.body != excluded.body''', (result_id, source, body, published_at))
    return len(by_id)
