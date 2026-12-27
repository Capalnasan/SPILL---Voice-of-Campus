import argparse
import hashlib
from tempfile import mkdtemp
import json
from pathlib import Path
import torch
from torch import nn


root = Path(__file__).resolve().parent
data = root / "dataset_production"


def training_rows(manifest):
    for name, checksum in manifest["active_files"].items():
        if name.startswith("checkpoints/train-through-") and name.endswith(".jsonl"):
            break
    else:
        raise ValueError("Missing audited training checkpoint")

    through = int(Path(name).stem.split("-")[-1])
    sources = [(data / name, checksum)]
    for batch in manifest["batches"][through:]:
        path = data / batch["filename"]
        if path.parent == data / "train":
            sources.append((path, manifest["sha256"][path.name]))

    seen = set()
    for path, expected in sources:
        contents = path.read_bytes()
        if hashlib.sha256(contents).hexdigest() != expected:
            raise ValueError(f"Checksum mismatch: {path}")
        for line in contents.decode("utf-8").splitlines():
            row = json.loads(line)
            text = row["draft"]["text"]
            if text in seen:
                raise ValueError(f"Duplicate draft in {path}")
            seen.add(text)
            yield row
    if len(seen) != manifest["accepted"]["train"]:
        raise ValueError("Training count differs from audited manifest")


def encode(obj):
    return list(json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode())

def build_model():
    model = nn.Sequential(nn.Embedding(258,128), nn.GRU(128,192,2,batch_first=True))
    head = nn.Linear(192,258)
    optimizer = torch.optim.AdamW([*model.parameters(), *head.parameters()], lr=.003)
    return model, head, optimizer


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--steps", type=int, default=300)
    parser.add_argument("--manifest", type=Path, default=data / "manifests/manifest-0014.json")
    args = parser.parse_args()
    if args.steps < 1:
        parser.error("--steps must be positive")

    torch.manual_seed(42)
    torch.set_num_threads(3)
    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    samples = []
    for row in training_rows(manifest):
        prompt = encode(row["draft"]) + [256]
        answer = encode(row["target"]) + [257]
        samples.append((torch.tensor(prompt + answer[:-1]), torch.tensor([-100]*(len(prompt)-1) + answer)))

    local = root / "local"
    local.mkdir(exist_ok=True)
    run = Path(mkdtemp(prefix="scratch-", dir=local))
    (run / "manifest.json").write_bytes(args.manifest.read_bytes())
    print(f"Training on {len(samples)} rows. Output: {run}", flush=True)

    model, head, optimizer = build_model()
    for step in range(1, args.steps + 1):
        batch = [samples[i] for i in torch.randint(len(samples),(4,))]
        x,y = [nn.utils.rnn.pad_sequence(items,batch_first=True,padding_value=pad) for items,pad in zip(zip(*batch),(0,-100))]
        optimizer.zero_grad()
        output,_ = model(x)
        loss = nn.functional.cross_entropy(head(output).transpose(1,2),y)
        loss.backward()
        optimizer.step()
        if step in (1, args.steps) or step % 50 == 0:
            print(step,loss.item(),flush=True)
            torch.save(dict(step=step,model=model.state_dict(),head=head.state_dict(),optimizer=optimizer.state_dict(),rng=torch.get_rng_state()),run/"temp")
            (run/"temp").replace(run/"checkpoint.pt")


if __name__ == "__main__":
    main()
