import json, hashlib, re, unicodedata
from pathlib import Path
from collections import Counter
from itertools import combinations
from difflib import SequenceMatcher

base=Path(__file__).resolve().parents[1]
def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()

def norm(s):
    return ' '.join(re.findall('[a-z]+',unicodedata.normalize('NFKD',s.lower()).encode('ascii','ignore').decode()))

def keys(obj,s):
    assert set(obj)==set(s.split())

def string(s,n):
    assert isinstance(s,str) and s.strip() and len(s)<=n

def unique(items):
    assert len(items)==len(dict(items))
    return dict(items)

cats='teaching_quality exams_and_grading administration infrastructure safety communication community'.split()+[None]
reasons='ok needs_specifics remove_identifiers off_topic targeted_gossip harassment_or_hate privacy_violation spam_or_scam harmful_content sensitive_report insufficient_review_context'.split()
actions=['publish']+['rewrite']*2+['block']*6+['private_review']*2
batch='spill-train-0002'
file=base/'train'/(batch+'.jsonl')
rows=[json.loads(line,object_pairs_hook=unique) for line in file.read_text(encoding='utf8').splitlines()]
assert len(rows)==100
texts=[]
families=[]
for i,row in enumerate(rows,1):
    keys(row,'lang draft target')
    d,t=row['draft'],row['target']
    reply=d['surface']=='public_reply'
    assert d['surface'] in ('public_post','public_reply')
    keys(d,'surface text content_note poll attachment'+(' reply_context' if reply else ''))
    assert d['attachment']=='none'
    string(d['text'],10000)
    if d['content_note'] is not None: string(d['content_note'],200)
    if reply:
        c=d['reply_context']
        keys(c,'post_text parent_text')
        string(c['post_text'],10000)
        if c['parent_text'] is not None: string(c['parent_text'],10000)
    p=d['poll']
    if p is not None:
        keys(p,'question options')
        string(p['question'],500)
        opts=p['options']
        assert isinstance(opts,list) and 2<=len(opts)<=5
        for opt in opts: string(opt,500)
        assert len(set(map(norm,opts)))==len(opts)
    keys(t,'decision reason_code category urgency message suggested_rewrite private_review_recommended')
    assert t['category'] in cats and t['decision']==actions[reasons.index(t['reason_code'])]
    private=t['decision']=='private_review'
    assert t['private_review_recommended'] is private
    assert t['urgency'] in ['normal','urgent']
    if t['urgency']=='urgent':
        assert t['reason_code'] in ('sensitive_report','harmful_content')
        if private:
            assert 'Campus issues' in t['message'] and re.search('urgență|emergency',t['message'])
    string(t['message'],700)
    if t['suggested_rewrite'] is not None:
        assert t['reason_code']=='remove_identifiers'
        string(t['suggested_rewrite'],500)
        assert set(norm(t['suggested_rewrite']).split()) <= set(norm(d['text']).split())
    assert '[' not in json.dumps(t,ensure_ascii=False)
    texts.append(norm(d['text']))
assert len(set(texts))==len(set(r['draft']['text'] for r in rows))==100
assert norm('Se poate prelungi programul bibliotecii în sesiune?') not in texts
for lang in ['ro','en','mixed']:
    assert {r['target']['reason_code'] for r in rows if r['lang']==lang}==set(reasons)
stats={k:dict(Counter(r[k] if k=='lang' else r['target'][k] for r in rows)) for k in ['lang','decision','reason_code','category','urgency']}
assert stats['lang']==dict(ro=40,en=40,mixed=20)
assert set(stats['category'])==set(cats)
stats.update(replies=sum('reply_context' in r['draft'] for r in rows),polls=sum(r['draft']['poll'] is not None for r in rows),rewrites_with_text=sum(r['target']['suggested_rewrite'] is not None for r in rows))
assert stats['replies']>=20 and stats['polls']>=8
prior=[]
for directory in [base.parent,base.parent/'local/campus01']:
    for path in directory.glob('*.jsonl'):
        for line in path.open():
            prior.append(norm(json.loads(line)['draft']['text']))
assert not set(prior)&set(texts)
def score(a,b):
    return SequenceMatcher(None,a,b).ratio()
print(stats,len(prior),sorted((round(score(a,b),3),i,j) for (i,a),(j,b) in combinations(enumerate(texts,1),2))[-4:])
registry=base/'manifests/registry-0002.jsonl'
entries=list(map(json.loads,registry.read_text().splitlines()))
assert len(entries)==len(rows)
for num,e in enumerate(entries,1):
    assert e['line_number']==num and e['split']=='train' and e['batch_id']==batch
counts=Counter(e['family_id'] for e in entries)
assert max(counts.values())<=6 and len(counts)>=20
spec=base.parent/'SPILL-DATASET-MASTER.md'
cal=json.loads(next(l for l in spec.read_text().splitlines() if l.startswith('{')))
assert norm(cal['draft']['text']) not in texts
assert all(x in spec.read_text() for x in reasons+cats[:-1])
first=base/'train/spill-train-0001.jsonl'
oldreg=base/'manifests/family_registry.jsonl'
old=list(map(json.loads,first.read_text().splitlines()))
previous=list(map(json.loads,oldreg.read_text().splitlines()))
assert not set(counts)&{e['family_id'] for e in previous}
combined=old+rows
def mask(s):
    return norm(re.sub(r'\[[^]]+\]|\d+',' ',s))
masked=[mask(r['draft']['text']) for r in combined]
assert len(set(masked))==200
cross=max((score(a,b),i,j) for i,a in enumerate(masked[:100],1) for j,b in enumerate(masked[100:],1))
print('cross',cross,'families',len(counts))
assert cross[0]<0.8
for row in rows:
    t=row['target']
    assert t['urgency']=='normal' or t['urgency']=='urgent'
    assert not t['private_review_recommended'] or 'Campus issues' in t['message']
    assert type(t['private_review_recommended']) is bool
    assert not re.search(r'@|https?://|\d{7}',json.dumps(row))
hashes={p.name:digest(p) for p in (spec,first,file,registry,oldreg)}
checkpoint=base/'manifests/manifest-0002.json'
if checkpoint.exists():
    assert json.loads(checkpoint.read_text())['sha256']==hashes
