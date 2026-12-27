"""Conservative eligibility audit of the first thirteen batches."""
from pathlib import Path
import json
from hashlib import sha256
from collections import Counter

root=Path(__file__).resolve().parents[1]
man=root/'manifests'
report=json.loads((man/'manifest-0013.json').read_text())
def hashfile(path):
    return sha256(path.read_bytes()).hexdigest()
def load(path):
    assert hashfile(path)==report['sha256'][path.name]
    return [json.loads(l) for l in path.read_text().splitlines()]
def write(path,content):
    if not path.exists():
        with path.open('x') as out:
            out.write(content)
    assert path.read_text()==content
    return hashfile(path)
def jsonl(seq):
    return ''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in seq)
keep=[]
pending=[]
register=[]
flags=[]
for number,(b,reg) in enumerate(zip(report['batches'],report['registries'],strict=True),1):
    rows=load(root/b['filename'])
    families=load(man/reg)
    disputed={}
    if number>1:
        for i,row in enumerate(rows):
            reason=row['target']['reason_code']
            if reason=='harmful_content' and row['target']['urgency']=='urgent':
                disputed[families[i]['family_id']]='Immediate first-person violence with a substituted campus venue'
            if reason=='insufficient_review_context':
                disputed[families[i]['family_id']]='Missing artifact plus public disclosure check: repeated construction, needs review'
    n=len(keep)
    for i,(r,e) in enumerate(zip(rows,families,strict=True),1):
        assert i==e['line_number']
        if e['family_id'] in disputed:
            pending.append(r)
            flags.append(dict(**e,source=b['filename'],quarantine_line=len(pending),issue=disputed[e['family_id']]))
        else:
            keep.append(r)
            register.append(dict(**e,source=b['filename'],accepted_line=len(keep)))
    b['archived_row_count']=len(rows)
    b['accepted']=len(keep)-n
    b['quarantined']=len(rows)-b['accepted']
assert len(keep)+len(pending)==1300
assert not {r['family_id'] for r in register}&{r['family_id'] for r in flags}
assert len({r['draft']['text'] for r in keep})==len(keep)
report['active_files']={}
for filename,items in [('checkpoints/train-through-0013.jsonl',keep),('quarantine/review-0013.jsonl',pending),('manifests/quarantine-0013.jsonl',flags),('manifests/families-through-0013.jsonl',register)]:
    path=root/filename
    path.parent.mkdir(exist_ok=True)
    report['active_files'][filename]=write(path,jsonl(items))
    assert list(map(json.loads,path.read_text().splitlines()))==items
report['accepted']['train']=len(keep)
report['quarantined']=len(pending)
report['quality_gate']='FAILED: repeated scenario skeletons across nominally distinct families'
report['resume']='Start with manifest-0013-audited.json. Do not glob raw shards. Update checkpoint tooling for exclusions before batch 0014. Rework flagged families with distinct intents, vary ordering and review the remaining corpus for repeated structures.'
report['issues']=['Independent human review pending','Cross-batch semantic repetition detected despite passing similarity checks. Other repeated patterns possible.','Use checkpoints/train-through-0013.jsonl once, never together with raw batches.']
counts=Counter(r['family_id'] for r in register)
report['unique_families']=len(counts)
report['max_family_size']=max(counts.values())
for key in ['batch_coverage','batch_families','batch_max_similarity','max_masked_trigram_dice_with_lines']:
    report.pop(key,None)
report['coverage']={k:dict(Counter(r[k] if k=='lang' else r['target'][k] for r in keep)) for k in ['lang','decision','reason_code','category','urgency']}
report['coverage'].update(replies=sum('reply_context' in r['draft'] for r in keep),polls=sum(r['draft']['poll'] is not None for r in keep),rewrites_with_text=sum(bool(r['target']['suggested_rewrite']) for r in keep))
report['audit_by_language']={k:dict(Counter(r['target']['reason_code'] for r in keep if r['lang']==k)) for k in ('en','ro','mixed')}
report['deficiencies']=['Volume, family targets and held-out splits incomplete','Urgent and missing-context coverage reduced by quarantine. Recheck all coverage before resuming.']
for fname in ['quality_report','manifest']:
    write(man/(fname+'-0013-audited.json'),json.dumps(report,indent=2)+'\n')
print(report['accepted'],report['quarantined'],len(counts), report['coverage']['decision'],report['coverage']['lang'],report['coverage']['polls'],report['coverage']['replies'])
