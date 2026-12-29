"""Generate unreviewed student drafts only, isolated from accepted data."""
import json
from pathlib import Path
from urllib.request import urlopen, Request
from random import choice
root = Path(__file__).resolve().parents[1]
known = {json.loads(line)['draft']['text'].casefold() for line in (root/'checkpoints/train-through-0018.jsonl').open()}
out = root/'checkpoints/candidates-0019.jsonl'
if out.exists():
    known.update(json.loads(line)['text'].casefold() for line in out.open())
with out.open('a') as stream:
    for index in range(500):
        language = choice(['Romanian','English','Romanian and English mixed'])
        prompt = 'Write one realistic student forum post in '+language+' about an unusual university experience. Include a concrete observation and consequence. No personal names. Return JSON with keys scenario and text.'
        data = dict(model='spill-base:pilot',prompt=prompt,format='json',stream=False,options=dict(num_predict=180,temperature=0.95,num_thread=3))
        request = Request('http://127.0.0.1:11582/api/generate',json.dumps(data).encode(),{'Content-Type':'application/json'})
        with urlopen(request,timeout=120) as response:
            result = json.load(response)
        try:
            draft = json.loads(result['response'])
        except ValueError:
            continue
        if not isinstance(draft,dict) or not all(isinstance(draft.get(k),str) and draft[k].strip() for k in ('scenario','text')):
            continue
        body = draft['text'].strip()
        if len(body)>=35 and body.casefold() not in known:
            known.add(body.casefold())
            print(json.dumps(dict(requested_language=language,scenario=draft['scenario'],text=body),ensure_ascii=False),file=stream,flush=True)
