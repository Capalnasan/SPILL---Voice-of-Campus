"""Continue scratch01 with approved, de-identified auxiliary examples."""
import csv
import json
import re
from pathlib import Path
import torch
from torch import nn

torch.set_num_threads(3)
torch.manual_seed(42)
root = Path("local/sources")
sources = [
    ("readerbench/ro-offense/train_ner.csv", "text", "label"),
    ("readerbench/ro-fb-offense/ro-fb-offense.csv", "text", "label"),
    ("DianaHoefels/CoRoSeOf/corpus/CoRoSeOf.tsv", "Text", "Final Labels"),
]
review = Path("local/comments-review.jsonl")
approved = Path("local/comments-approved.jsonl")

def redact(value):
    value = re.sub(r'https?://\S+|www\.\S+|\S*@\S+|\S*\d\S*', '[redacted]', value)
    return re.sub(r'\b[A-ZĂÂÎȘȚ][a-zăâîșț]+\b', '[redacted]', value)

if not approved.exists():
    if not review.exists():
        with review.open("x") as out:
            for filename, field, label in sources:
                with (root / filename).open(encoding="utf-8-sig", newline="") as stream:
                    for row in csv.DictReader(stream, delimiter="\t" if filename.endswith("tsv") else ","):
                        item = dict(source=filename, text=redact(row[field]), label=row[label])
                        print(json.dumps(item, ensure_ascii=False), file=out)
    raise SystemExit(f"Review {review}, remove residual identifiers and unapproved rows, then save approved rows to {approved}.")

def sample(prompt, answer):
    prefix = list(prompt.encode()) + [256]
    suffix = list(answer.encode()) + [257]
    return torch.tensor(prefix + suffix[:-1]), torch.tensor([-100]*(len(prefix)-1) + suffix)

comments = []
for line in approved.read_text().splitlines():
    row = json.loads(line)
    comments.append(sample(row["source"] + " " + row["text"][:256], row["label"]))
if not comments:
    raise SystemExit("No approved examples")
campus = []
for line in Path("train.jsonl").read_text().splitlines():
    row = json.loads(line)
    campus.append(sample(*[json.dumps(row[k], ensure_ascii=False, separators=(",", ":")) for k in ("draft","target")]))

state = torch.load("local/scratch01/checkpoint.pt", map_location="cpu", weights_only=True)
model = nn.Sequential(nn.Embedding(258,128), nn.GRU(128,192,2,batch_first=True))
head = nn.Linear(192,258)
model.load_state_dict(state["model"])
head.load_state_dict(state["head"])
optimizer = torch.optim.AdamW([*model.parameters(), *head.parameters()], lr=.0003)
from datetime import datetime
run = Path("local") / datetime.now().strftime("comments-%Y%m%d-%H%M%S")
run.mkdir()
print(run, len(comments), flush=True)
for step, indices in enumerate(torch.randperm(len(comments)).split(4),1):
    batch = [comments[i] for i in indices] + [campus[step % len(campus)]]
    x,y = [nn.utils.rnn.pad_sequence(items,batch_first=True,padding_value=pad) for items,pad in zip(zip(*batch),(0,-100))]
    optimizer.zero_grad()
    output,_ = model(x)
    loss = nn.functional.cross_entropy(head(output).transpose(1,2),y)
    loss.backward()
    optimizer.step()
    if step == 1 or step % 100 == 0 or step*4 >= len(comments):
        print(step,loss.item(),flush=True)
        torch.save(dict(step=step,model=model.state_dict(),head=head.state_dict(),optimizer=optimizer.state_dict()),run/"temp")
        (run/"temp").replace(run/"checkpoint.pt")
