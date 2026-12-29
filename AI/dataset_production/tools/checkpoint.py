"""Pack manually authored notes and audit against earlier training shards."""
import json
import re
import sys
from pathlib import Path
from collections import Counter
from itertools import chain
from hashlib import sha256
from difflib import SequenceMatcher

base = Path(__file__).resolve().parents[1]
man = base / 'manifests'
number = int(sys.argv[1])
tag = f'{number:04d}'
previous = man / f'manifest-{number-1:04d}-reviewed.json'
if not previous.exists():
    previous = man / f'manifest-{number-1:04d}.json'
audited = man / f'manifest-{number-1:04d}-audited.json'
if audited.exists():
    previous = audited
meta = json.loads(previous.read_text())
assert meta['next_batch']['train'] == number
paths = [base.parent/'SPILL-DATASET-MASTER.md']
paths += [base/item['filename'] for item in meta['batches']]
paths += [man/name for name in meta['registries']]
def digest(p):
    return sha256(p.read_bytes()).hexdigest()
for path in paths:
    assert digest(path) == meta['sha256'][path.name], path

def read(path):
    return list(map(json.loads,path.read_text().splitlines()))

old = list(chain.from_iterable(read(p) for p in paths if p.parent == base/'train'))
families = list(chain.from_iterable(read(p) for p in paths if p.parent == man))
archived = list(old)
archived_families = list(families)
if "active_files" in meta:
    active = meta["active_files"]
    for name,checksum in active.items():
        assert digest(base/name)==checksum
    old = read(base/'checkpoints/train-through-0013.jsonl')
    families = read(man/'families-through-0013.jsonl')
    for item in meta['batches'][13:]:
        old.extend(read(base/item['filename']))
    for name in meta['registries'][13:]:
        families.extend(read(man/name))
    assert all(r == archived[e['line_number']-1+100*(int(e['batch_id'][-4:])-1)] for r,e in zip(old,families,strict=True))
    assert len(archived)==len(old)+meta['quarantined']
assert len(old)==len(families)==meta['accepted']['train']
batch = 'spill-train-'+tag
file = base/'train'/(batch+'.jsonl')
registry = man/f'registry-{tag}.jsonl'
notes = (man/f'notes-{tag}.txt').read_text().splitlines()
import unicodedata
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
rows = []
entries = []
family_ids = {e['description']:e['family_id'] for e in archived_families}
for i,line in enumerate(notes,1):
    values=line.split('|')
    assert 4<=len(values)<=9
    assert not any('~' in part for j,part in enumerate(values) if j!=6), (i,family)
    family,code,body,msg,post,parent,poll,rw,note=values+['']*(9-len(values))
    assert family.strip() and not (parent and not post)
    idx='onrfghvsxdi'.index(code[0])
    draft=dict(surface='public_reply' if post else 'public_post',text=body,content_note=note or None,poll=None,attachment='none')
    if poll:
        q,*opts=poll.split('~')
        draft['poll']=dict(question=q,options=opts)
    if post:
        draft['reply_context']=dict(post_text=post,parent_text=parent or None)
    target=dict(decision=actions[idx],reason_code=reasons[idx],category=cats['TEAISMC-'.index(code[1])],urgency='urgent' if code.endswith('!') else 'normal',message=msg,suggested_rewrite=rw or None,private_review_recommended=idx>=9)
    rows.append(dict(lang='ro' if i<=40 else 'en' if i<=80 else 'mixed',draft=draft,target=target))
    fid=family_ids.setdefault(family,f'train-{len(archived)+i:06d}')
    entries.append(dict(family_id=fid,description=family,split='train',batch_id=batch,line_number=i,review_status='human_pending'))
def encode(items):
    return ''.join(json.dumps(item,ensure_ascii=False)+'\n' for item in items)
payload=encode(rows)
rows=[json.loads(line,object_pairs_hook=unique) for line in payload.splitlines()]
assert len(rows)==100
texts=[]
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

assert all(t['target']['urgency'] in ['normal','urgent'] for t in rows)
assert all('Campus issues' in r['target']['message'] for r in rows if r['target']['private_review_recommended'])
assert all(17<=stats['decision'][k]<=23 for k in actions[1:]) and 37<=stats['decision']['publish']<=43
assert not re.search(r'@|https?://|\d{7}',payload)
def masked(r):
    return norm(re.sub(r'\[[^]]+\]|\d+',' ',r['draft']['text']))
seen=[masked(r) for r in archived]
new=[masked(r) for r in rows]
assert len(set(seen+new))==len(archived)+len(rows)
# Index character shingles. A shared substring of length >= 4
# must share a trigram. Compare Dice similarity and inspect the nearest pair.
from collections import defaultdict
index=defaultdict(list)
lengths=[]
best=(0,0,0)
for pos,s in enumerate(seen+new,1):
    grams={s[k:k+3] for k in range(len(s)-2)}
    if pos>len(old):
        shared=Counter(j for word in grams for j in index[word])
        for j,hits in shared.items():
            overlap=2*hits/(len(grams)+lengths[j-1])
            best=max(best,(overlap,j,pos))
            if overlap>=.65:
                assert SequenceMatcher(None,(seen+new)[j-1],s).ratio()<.78,(pos,j)
    lengths.append(len(grams))
    for word in grams:
        index[word].append(pos)
print(stats,best)
counts=Counter(e['family_id'] for e in families+entries)
assert max(counts.values())<=6
assert not {e['family_id'] for e in entries} & {e['family_id'] for e in read(man/'quarantine-0013.jsonl')}
assert len(counts)>=meta['unique_families']
meta['independent_human_review']='pending'
meta['quality_gate']='Current batch passed local checks. Prior audit exclusions retained.'
meta['active_file_rule']='Use the train-through-0013 checkpoint plus only entries in batches after 0013. Registries follow the same rule.'
meta['audit_by_language']={lang:dict(Counter(r['target']['reason_code'] for r in old+rows if r['lang']==lang)) for lang in ('ro','en','mixed')}
meta['deficiencies']=['Held-out splits not started','Training and family count goals outstanding','Further semantic audit needed across archived families']

assert norm(json.loads(next(l for l in paths[0].read_text().splitlines() if l.startswith('{')))['draft']['text']) not in new
for dest,content in [(file,payload),(registry,encode(entries))]:
    if dest.exists():
        assert dest.read_text()==content
    else:
        with dest.open('x') as out:
            out.write(content)
assert read(file)==rows and read(registry)==entries
meta['batches'].append(dict(filename=str(file.relative_to(base)),accepted=len(rows),rejected=0))
meta['registries'].append(registry.name)
meta['accepted']['train']+=len(rows)
meta['next_batch']['train']+=1
meta['unique_families']=len(counts)
meta['max_family_size']=max(counts.values())
meta['batch_coverage']=stats
meta['batch_families']=len(set(e['family_id'] for e in entries))
meta.pop('batch_max_similarity',None)
meta['max_masked_trigram_dice_with_lines']=best
meta.pop('max_cross_batch_similarity',None)
meta['resume']=f"Read specification and manifest-{tag}.json. Use only manifest-listed active files, never glob train. Next training batch {number+1:04d}."
meta['issues']=['Independent human review pending','Use only the audited checkpoint and subsequent accepted batches. Repeated scenario structures remain a review risk.']
meta['checks_performed']=['Schema, type, range, context, urgency, decision, privacy and rewrite checks','Model review of context, intent, labels and feedback','Normalized text versus legacy JSONL, masked trigram Dice across prior and new training drafts, SequenceMatcher at Dice >= 0.65','SHA-256 checkpoint verification, family cap and coverage']
for p in (file,registry):
    meta['sha256'][p.name]=digest(p)
for k,values in json.loads(json.dumps(stats)).items():
    if isinstance(values,int):
        meta['coverage'][k]+=values
    else:
        for key,n in values.items():
            meta['coverage'][k][key]=meta['coverage'][k].get(key,0)+n
for name in ['quality_report','manifest']:
    dest=man/f'{name}-{tag}.json'
    if dest.exists():
        assert json.loads(dest.read_text())==json.loads(json.dumps(meta))
    else:
        with dest.open('x') as out:
            print(json.dumps(meta,indent=2),file=out)
print(meta['accepted'],meta['unique_families'])
