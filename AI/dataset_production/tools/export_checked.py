"""Publish a final snapshot only when coverage gates pass."""
import sqlite3,json,os,tempfile
from pathlib import Path
from collections import Counter
root=Path(__file__).resolve().parents[1]/'production'
db=sqlite3.connect(root/'records.sqlite')
db.execute('begin')
totals=dict(train=100000,val=5000,test=5000)
report={}
issues=[]
assigned={}
for split,goal in totals.items():
    records=[json.loads(r) for r, in db.execute('select record from records where split=?',(split,))]
    n=len(records)
    stats=dict(count=n,language=Counter(r['lang'] for r in records),replies=sum('reply_context' in r['draft'] for r in records),polls=sum(bool(r['draft']['poll']) for r in records))
    for k in ('decision','category','reason_code','urgency'):
        stats[k]=Counter(str(r['target'][k]) for r in records)
    report[split]=stats
    if n<goal or stats['replies']<.2*n or stats['polls']<.08*n:
        issues.append(split+' volume or surfaces')
    for field,ratios in [('decision',dict(publish=.4,rewrite=.2,block=.2,private_review=.2)),('language',dict(ro=.4,en=.4,mixed=.2))]:
        for label,ratio in ratios.items():
            if abs(stats[field][label]-ratio*n)>.03*n:
                issues.append(split+' '+label)
    for lang in ['ro','en','mixed']:
        if len({r['target']['reason_code'] for r in records if r['lang']==lang})!=11:
            issues.append(split+' reasons '+lang)
    if len(stats['category'])!=8 or len(stats['urgency'])!=2:
        issues.append(split+' coverage')
    families=Counter(f for f, in db.execute('select family from records where split=?',(split,)))
    stats['families']=len(families)
    if split=='train' and len(families)<20000 or max(families.values(),default=0)>6:
        issues.append(split+' family limits')
    for family in families:
        if assigned.setdefault(family,split)!=split:
            issues.append('family overlap')
summary=dict(splits=report,issues=issues,rejected=db.execute('select count(*) from rejected').fetchone()[0],review=dict(db.execute('select status,count(*) from records group by status')),limitations=['Same model used for generation and screening','Semantic family isolation requires independent review'])
tmp=root/'progress.tmp'
tmp.write_text(json.dumps(summary,indent=2))
tmp.replace(root/'progress.json')
print({s:d['count'] for s,d in report.items()},len(issues),'outstanding checks')
if issues:
    raise SystemExit(1)
list_id={name:i for i,name in enumerate(assigned,1)}
stage=Path(tempfile.mkdtemp(dir=root))
with (stage/'family_registry.jsonl').open('w') as registry:
    for split in totals:
        with (stage/(split+'.jsonl')).open('w') as out:
            for i,(family,data,status) in enumerate(db.execute('select family,record,status from records where split=? order by rowid',(split,)),1):
                print(data,file=out)
                print(json.dumps(dict(family_id=list_id[family],description=family,split=split,line_number=i,review_status=status)),file=registry)
for name in ['manifest','quality_report']:
    (stage/(name+'.json')).write_text(json.dumps(summary,indent=2))
stage.rename(root/'final')
