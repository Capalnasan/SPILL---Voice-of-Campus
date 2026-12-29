"""Reconcile an active training checkpoint and its registered incremental batches."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[1]
man = root / 'manifests'
tag = f'{int(sys.argv[1]):04d}'
meta = json.loads((man / f'manifest-{tag}.json').read_text())

def load(name):
    path = root / name
    checksum = meta['active_files'].get(name) or meta['sha256'][path.name]
    assert sha256(path.read_bytes()).hexdigest() == checksum, name
    return list(map(json.loads, path.read_text().splitlines()))

rows = load('checkpoints/train-through-0013.jsonl')
entries = load('manifests/families-through-0013.jsonl')
for batch, registry in zip(meta['batches'][13:], meta['registries'][13:], strict=True):
    records = load(batch['filename'])
    index = load('manifests/' + registry)
    assert len(records) == len(index) == batch['accepted']
    for number, item in enumerate(index, 1):
        assert item['line_number'] == number
        assert item['batch_id'] == Path(batch['filename']).stem
    rows.extend(records)
    entries.extend(index)
assert len(rows) == len(entries) == meta['accepted']['train']
assert len({r['draft']['text'].strip().casefold() for r in rows}) == len(rows)
assert len({e['family_id'] for e in entries}) == meta['unique_families']
coverage = {'lang': dict(Counter(r['lang'] for r in rows))}
for key in ('decision','category','reason_code','urgency'):
    coverage[key] = dict(Counter(str(r['target'][key]) if r['target'][key] is not None else 'null' for r in rows))
coverage['polls'] = sum(bool(r['draft']['poll']) for r in rows)
coverage['replies'] = sum('reply_context' in r['draft'] for r in rows)
for key, value in coverage.items():
    assert value == meta['coverage'][key], key
review = meta.get('human_review', {})
if review.get('status') == 'passed':
    reviewed = [entry for entry in entries if int(entry['batch_id'][-4:]) <= review['through_train_batch']]
    assert len(reviewed) == review['accepted_train']
    for entry in reviewed:
        entry['review_status'] = 'human_passed'
report = dict(review_status=dict(Counter(e['review_status'] for e in entries)),accepted=meta['accepted'],coverage=coverage,unique_families=meta['unique_families'],sha256={})
for prefix, data in [('train', rows), ('families', entries)]:
    path = root / 'checkpoints' / f'{prefix}-through-{tag}.jsonl'
    content = ''.join(json.dumps(row,ensure_ascii=False)+'\n' for row in data)
    if prefix == 'families':
        path = path.with_suffix('.reviewed.jsonl')
    if path.exists():
        assert path.read_text() == content
    else:
        with path.open('x') as out:
            out.write(content)
    report['sha256'][path.name] = sha256(path.read_bytes()).hexdigest()
(root/'checkpoints'/f'coverage-{tag}.json').write_text(json.dumps(report,indent=2)+'\n')
print(report['accepted'], coverage['decision'], coverage['polls'], coverage['replies'])
