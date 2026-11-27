"""Publish a result summary or migrate completed local runs to the read-only website."""
import argparse
import hashlib
import json
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.core.scorer import WEIGHTS
from app.services.public_results import STORE, publish
from app.settings import HOME


def history_records(path):
    """Read a consistent snapshot without starting the legacy server or its runner."""
    with closing(sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)) as conn:
        conn.row_factory = sqlite3.Row
        conn.execute('BEGIN')
        runs = conn.execute("""
            SELECT id, status, json_extract(body,'$.name') AS team,
                   json_extract(body,'$.team_id') AS team_id,
                   json_extract(body,'$.submission_version') AS version,
                   json_extract(body,'$.model.model_id') AS model,
                   json_extract(body,'$.model.provider') AS provider,
                   json_extract(body,'$.kind') AS kind, json_extract(body,'$.official') AS official,
                   json_extract(body,'$.mode') AS mode, json_extract(body,'$.calls') AS calls,
                   json_extract(body,'$.early_stop') AS early_stop, json_extract(body,'$.cohort') AS cohort,
                   json_extract(body,'$.finished_at') AS completed_at,
                   json_extract(body,'$.prompt.version') AS prompt_version
            FROM runs WHERE status='completed' ORDER BY id
            """).fetchall()
        records = []
        for run in runs:
            counts = {key: {'total': 0, 'correct': 0} for key in WEIGHTS}
            progress = conn.execute("""
                SELECT json_extract(q.value,'$.level') || '_' || json_extract(q.value,'$.role') AS dimension,
                       COUNT(*) AS total, COUNT(res.question_id) AS completed,
                       COALESCE(SUM(json_extract(res.body,'$.correct')),0) AS correct,
                       SUM(CASE WHEN json_extract(res.body,'$.status')='infrastructure_error' THEN 1 ELSE 0 END) AS infra
                FROM runs r, json_each(r.body,'$.questions') q
                LEFT JOIN results res ON res.run_id=r.id AND res.question_id=json_extract(q.value,'$.question_id')
                WHERE r.id=? GROUP BY dimension
                """, (run['id'],)).fetchall()
            if not progress or any(r['total'] != r['completed'] or r['infra'] or r['dimension'] not in counts for r in progress):
                print(f"跳过 {run['id']}，成绩缺失或有基础设施错误。", file=sys.stderr)
                continue
            if not run['completed_at']:
                print(f"跳过 {run['id']}，缺少完成时间。", file=sys.stderr)
                continue
            if run['provider'] == 'mock' or run['kind'] == 'mock':
                kind = 'mock'
            elif run['kind'] == 'official' and run['official']:
                kind = 'official'
            else:
                kind = 'test'
            for row in progress:
                counts[row['dimension']] = {'total': row['total'], 'correct': row['correct']}
            mode = run['mode']
            calls = 1 if mode == 'single_pass' else run['calls']
            rules = (run['kind'], run['cohort'] or run['id'], mode, calls, bool(run['early_stop']))
            group_id = hashlib.sha256(json.dumps(rules, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:16]
            label = {'official': '正式全量', 'test': '测试', 'mock': '模拟' }[kind]
            records.append({
                'id': run['id'], 'team': run['team'] or run['team_id'] or run['id'],
                'version': run['version'] or run['prompt_version'] or '未标注版本',
                'model': run['model'] or '未标注模型', 'kind': kind,
                'group': f'{label} · {group_id}', 'completed_at': run['completed_at'], 'dimensions': counts,
            })
        return records


def main():
    parser = argparse.ArgumentParser(description='在本机发布态势感知赛道的汇总成绩。')
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('file', type=Path, nargs='?', help='单条或数组格式的成绩 JSON')
    source.add_argument('--from-history', action='store_true', help='从旧系统迁移已完成成绩')
    parser.add_argument('--history-db', type=Path, default=HOME / 'wargame.sqlite', help='旧系统只读数据库路径')
    parser.add_argument('--store', type=Path, default=STORE, help='公开成绩库路径')
    args = parser.parse_args()
    try:
        if args.store.resolve() in {args.history_db.resolve(), (HOME / 'wargame.sqlite').resolve()}:
            raise ValueError('公开成绩库与旧数据库应使用不同文件。')
        if args.from_history:
            count = publish(history_records(args.history_db), 'history', args.store)
        else:
            data = json.loads(args.file.read_text(encoding='utf-8-sig'))
            count = publish(data if isinstance(data, list) else [data], 'external', args.store)
    except (OSError, ValueError, sqlite3.Error) as exc:
        parser.exit(1, f'发布失败：{exc}\n')
    print(f'已处理 {count} 条成绩。公开成绩库：{args.store}')


if __name__ == '__main__':
    main()
