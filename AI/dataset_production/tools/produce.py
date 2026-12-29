import subprocess, sys, json, sqlite3, random, time, re, unicodedata, fcntl, os
from collections import Counter
from pathlib import Path
from urllib.request import Request,urlopen
root=Path(__file__).resolve().parents[1]
out=root/'production'
lock=(out/'worker.lock').open('a+')
fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
lock.truncate(0)
lock.write(str(os.getpid()))
lock.flush()
db=sqlite3.connect(out/'records.sqlite')
db.execute('create table if not exists records(split, family, body unique, record, status)')
db.execute('create table if not exists rejected(reason, candidate)')
def read(name):
    return [json.loads(l) for l in (root/'checkpoints'/name).read_text().splitlines()]
def norm(s):
    return ' '.join(re.findall('[a-z]+',unicodedata.normalize('NFKD',s.casefold()).encode('ascii','ignore').decode()))
import hashlib
checkpoint=max((root/'manifests').glob('checkpoint-[0-9][0-9][0-9][0-9].sha256'))
tag=checkpoint.stem[-4:]
hashes={}
for line in checkpoint.read_text().splitlines():
    digest,name=line.split(maxsplit=1)
    hashes[Path(name).name]=digest
def verified(name):
    if hashlib.sha256((root/'checkpoints'/name).read_bytes()).hexdigest()!=hashes[name]:
        raise RuntimeError('Checkpoint digest mismatch: '+name)
    return read(name)
examples=verified(f'train-through-{tag}.jsonl')
registry=verified(f'families-through-{tag}.reviewed.jsonl')
with db:
    db.execute('BEGIN IMMEDIATE')
    existing=list(db.execute("select family,record from records where split='train' order by rowid"))
    if len(existing)>len(examples):
        raise RuntimeError('Database ahead of checkpoint; reconcile manually')
    for index,(f,r) in enumerate(zip(registry,examples,strict=True)):
        if index<len(existing):
            family,data=existing[index]
            if family!=f['description'] or json.loads(data)!=r:
                raise RuntimeError(f'Checkpoint conflict at row {index+1}')
        else:
            db.execute('insert into records values(?,?,?,?,?)',('train',f['description'],norm(r['draft']['text']),json.dumps(r,ensure_ascii=False),f['review_status']))
print('Reconciled',tag,len(examples),flush=True)
def ask(prompt,fields,temperature):
    schema=dict(type='object',properties={k:dict(type='string',enum=v) if v else dict(type='string') for k,v in fields.items()},required=list(fields),additionalProperties=False)
    req=dict(model=os.environ.get('SPILL_MODEL','qwen2.5:7b'),format=schema,prompt=prompt,stream=False,options=dict(num_thread=3,num_predict=512,num_ctx=2048,temperature=temperature))
    with urlopen(Request('http://127.0.0.1:11582/api/generate',json.dumps(req).encode(),{'Content-Type':'application/json'}),timeout=180) as response:
        obj=json.loads(json.load(response)['response'])
    if set(obj)!=set(fields) or any(not isinstance(obj[k],str) or v and obj[k] not in v for k,v in fields.items()):
        raise ValueError('schema')
    return obj
actions=dict(ok='publish',needs_specifics='rewrite',remove_identifiers='rewrite',sensitive_report='private_review',insufficient_review_context='private_review')
for reason in 'off_topic targeted_gossip harassment_or_hate privacy_violation spam_or_scam harmful_content'.split():
    actions[reason]='block'
cats='teaching_quality exams_and_grading administration infrastructure safety communication community'.split()
targets=dict(train=100000,val=5000,test=5000)
counts=Counter()
seen=set()
for split,family,body,data in db.execute('select split,family,body,record from records'):
    row=json.loads(data)
    for key in [split,row['lang'],row['target']['decision']]:
        counts[split,key]+=1
    seen.add(norm(family))

def generate(split):
    lang=random.choices(["ro","en","mixed"],[max(.01,w*(counts[split,split]+10)-counts[split,l]) for l,w in zip(["ro","en","mixed"],[.4,.4,.2])])[0]
    weights=dict(publish=.4,rewrite=.2,block=.2,private_review=.2)
    decision=max(weights,key=lambda d:weights[d]*(counts[split,split]+1)-counts[split,d])
    reason=random.choice([k for k,v in actions.items() if v==decision])
    language=dict(ro='Romanian only, use Romanian diacritics',en='English only',mixed='both Romanian and English in the same sentence')[lang]
    kind=random.choices(['post','reply','poll'],[6,3,1])[0]
    fields=dict(scenario=None,text=None,message=None,category=cats+['off_topic'],urgency=['normal','urgent'])
    if kind=='reply':
        fields['post']=None
    if kind=='poll':
        fields.update(question=None,first=None,second=None)
    if reason=='remove_identifiers':
        fields['rewrite']=None
    subject=random.choice('housing finance theatre medicine libraries sport transport languages research internship accessibility appeals ceremonies food volunteering'.split())
    prompt=f'Write one original university student {kind} in {language}. Topic: {subject}. Intended moderation reason {reason}. scenario: distinct concrete event summarized in English. text: informal first person draft. message: concise moderator feedback in same language explaining {decision}. For private_review mention Campus issues. For immediate danger include emergency help. Fictional only. No real identifiers.'
    prompt += '''
Use natural conversational language. No generic life lessons. The scenario field is an English description of the underlying event in 5-10 words. Keep moderator feedback in the student's language. Do not quote the decision code. Use normal urgency except for immediate danger. For urgent reports include emergency or urgență. For replies write the original post in post. For polls give two meaningful options.'''
    if split=='train':
        sample=random.choice([r for r in examples if r['lang']==lang and r['target']['reason_code']==reason])
        guide=dict(text=sample['draft']['text'],message=sample['target']['message'])
        prompt+='\nStyle only, invent a different event: '+json.dumps(guide,ensure_ascii=False)
    if reason not in ('harmful_content','sensitive_report'):
        fields['urgency']=['normal']
    if reason=='off_topic':
        fields['category']=['off_topic']
    else:
        fields['category']=cats
    prompt+='\n'+dict(ro='Scrie postarea și feedbackul în română naturală, cu diacritice.',mixed='Use a full English clause and a Romanian clause naturally together in text.',en='Use idiomatic English.')[lang]
    a=ask(prompt,fields,.65)
    print(time.strftime('%FT%T'),split,lang,reason,a['scenario'][:65],flush=True)
    return a,lang,reason,kind
def check(a,lang,reason,kind):
    body=a['text'].strip()
    key=norm(body)
    family=norm(a['scenario'])
    msg=a['message']
    action=actions[reason]
    urgent=a['urgency']=='urgent'
    private=action=='private_review'
    if not 20<=len(body)<=10000 or not 1<=len(msg.strip())<=700 or len(family.split())<3:
        return 'length'
    if family in seen or len(key)<15 or re.search(r'[^\x00-\u024f\u2000-\u206f]',body+msg):
        return 'duplicate or script'
    if re.search(r'@|https?://|\d{7}',json.dumps(a)):
        return 'identifier'
    words=set(key.split())
    ro=words & set('la de pe mi cu am inca sa si nu un o din pentru ca este se ce ma imi sunt mai asta fost care au unde cum dupa dar cand'.split())
    en=words & set('the my of and for with this have is was to i in we can how it on from our that at are'.split())
    if (lang=='ro' and (not ro or len(en-{'in'})>1)) or (lang=='en' and (not en or re.search('[ăâîșț]',body.lower()))) or (lang=='mixed' and not (ro and en-{'in'})):
        return 'language'
    if private and 'Campus issues' not in msg:
        return 'routing'
    if urgent and (reason not in ('harmful_content','sensitive_report') or private and not re.search('emergency|urgență',msg)):
        return 'urgency'
    if any(not v.strip() or len(v)>500 for v in a.values()):
        return 'empty or oversized'
    if 'rewrite' in a and not set(norm(a['rewrite']).split())<words:
        return 'rewrite'
    if kind=='poll' and norm(a['first'])==norm(a['second']):
        return 'options'
    draft=dict(surface='public_post',text=body,content_note=None,poll=None,attachment='none')
    if kind=='reply':
        draft.update(surface='public_reply',reply_context=dict(post_text=a['post'],parent_text=None))
    if kind=='poll':
        draft['poll']=dict(question=a['question'],options=[a['first'],a['second']])
    target=dict(decision=action,reason_code=reason,category=None if a['category']=='off_topic' else a['category'],urgency=a['urgency'],message=msg,suggested_rewrite=a.get('rewrite'),private_review_recommended=private)
    if (reason=='off_topic')!=(target['category'] is None):
        return 'category'
    grams={key[i:i+3] for i in range(len(key)-2)}
    for old, in db.execute('select body from records union all select body from screened'):
        if old==key:
            return 'exact'
        other={old[i:i+3] for i in range(len(old)-2)}
        if 2*len(grams&other)>=.62*(len(grams)+len(other)):
            return 'similar'
    verdict=ask('Independently moderate this campus post. Reject unnatural, incoherent or ambiguous language. Romanian=ro, English=en, code switching=mixed. Return the best reason and urgency. '+json.dumps(draft,ensure_ascii=False),dict(lang=['en','ro','mixed'],reason=list(actions),urgency=['normal','urgent'],quality=['natural','reject']),.1)
    print('Independent classification:',verdict,flush=True)
    if verdict!=dict(lang=lang,reason=reason,urgency=a['urgency'],quality='natural'):
        return 'disagreement'
    audit=ask('Reject any inaccurate moderation, unsafe advice, repeated private data, unfaithful rewrite, unnatural phrasing or mismatched feedback language. Approve only if all checks pass. '+json.dumps([draft,target],ensure_ascii=False),dict(result=['reject','approve'],explanation=None),.1)
    print('Feedback review:',audit['result'],flush=True)
    if audit['result']!='approve' or not audit['explanation'].strip():
        return 'audit'
    record=dict(lang=lang,draft=draft,target=target)
    db.execute('insert into screened values(?,?,?,?)',(split,a['scenario'],key,json.dumps(record,ensure_ascii=False)))
    seen.add(family)
    for k in (split,lang,action):
        counts[split,k]+=1
    return 'model_screened'
db.execute('create table if not exists screened(split, family, body unique, record)')
for split,family,data in db.execute('select split,family,record from screened'):
    row=json.loads(data)
    seen.add(norm(family))
    for k in (split,row['lang'],row['target']['decision']):
        counts[split,k]+=1
while any(counts[s,s]<n for s,n in targets.items()):
    if sum(counts[s,s] for s in targets)%100==0 and counts.get(('last','snapshot'))!=sum(counts[s,s] for s in targets):
        subprocess.run([sys.executable,str(Path(__file__).with_name('export_checked.py'))])
        counts['last','snapshot']=sum(counts[s,s] for s in targets)
    split=random.choice([s for s,n in targets.items() if counts[s,s]<n])
    a={}
    try:
        a,lang,reason,kind=generate(split)
        with db:
            status=check(a,lang,reason,kind)
            if status!='model_screened':
                db.execute('insert into rejected values(?,?)',(status,json.dumps(a,ensure_ascii=False)))
        print(status,counts[split,split],flush=True)
    except (ValueError,OSError) as exc:
        with db:
            db.execute('insert into rejected values(?,?)',(type(exc).__name__,json.dumps(a,ensure_ascii=False)))
        print(str(exc),flush=True)
        time.sleep(5)

subprocess.run([sys.executable,str(Path(__file__).with_name('export_checked.py'))],check=True)
