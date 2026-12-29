import json
from pathlib import Path
import random
import sys

mode = sys.argv[1] if len(sys.argv) > 1 else ""
production = mode in ("production", "prepare")
if mode == "production":
    dataset = Path(__file__).resolve().parent / "dataset_production/production/final"
    required = ("manifest.json", "quality_report.json", "train.jsonl", "val.jsonl", "test.jsonl", "family_registry.jsonl")
    if any(not (dataset / name).is_file() for name in required):
        raise SystemExit("Final dataset unavailable. Training was not started.")
    report = json.loads((dataset / "quality_report.json").read_text())
    if report["issues"]:
        raise SystemExit("Final dataset has unresolved quality gates.")
    for split, expected in (("train", 100000), ("val", 5000), ("test", 5000)):
        with (dataset / (split + ".jsonl")).open() as stream:
            count = sum(1 for line in stream if line.strip())
        if count != expected or report["splits"][split]["count"] != expected:
            raise SystemExit(f"Unexpected {split} count: {count}")

import torch
from peft import LoraConfig, PeftModel, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer

from data import dump, policy, root, rows

torch.set_num_threads(4)
torch.manual_seed(42)
random.seed(42)
local = root / "local"
base = local / "base"
tokenizer = AutoTokenizer.from_pretrained(base)
model = AutoModelForCausalLM.from_pretrained(base, torch_dtype=torch.float32)
if mode not in ("smoke", "pilot", "full", "export", "production", "prepare"):
    raise SystemExit("Choose smoke, pilot, full, export, prepare or production")
if mode == "export":
    merged = PeftModel.from_pretrained(
        model, local / (sys.argv[2] if len(sys.argv) > 2 else "best")
    ).merge_and_unload()
    merged.half().save_pretrained(local / "export")
    tokenizer.save_pretrained(local / "export")
    sys.exit()

smoke = mode in ("smoke", "pilot")
prepared = local / "production-init"
if mode == "production" and prepared.is_dir():
    model = PeftModel.from_pretrained(model, prepared, is_trainable=True)
else:
    model = get_peft_model(
        model,
        LoraConfig(
            r=8,
            lora_alpha=16,
            target_modules=["q_proj", "v_proj"],
            layers_to_transform=list(range(20, 24)),
            task_type="CAUSAL_LM",
        ),
    )
model.print_trainable_parameters()

# Freeze the common system prefix as a speed optimization for CPU experiments.
prefix = tokenizer.apply_chat_template([{"role": "system", "content": policy}])
if not production:
    with torch.no_grad():
        cache = model(
            input_ids=torch.tensor([prefix]), use_cache=True
        ).past_key_values.to_legacy_cache()


def loss(row):
    from transformers import DynamicCache

    messages = [
        {"role": "system", "content": policy},
        {"role": "user", "content": dump(row["draft"])},
    ]
    prompt = tokenizer.apply_chat_template(messages, add_generation_prompt=True)
    target = tokenizer.encode(
        dump(row["target"]) + tokenizer.eos_token, add_special_tokens=False
    )
    assert prompt[: len(prefix)] == prefix
    if not production:
        prompt = prompt[len(prefix) :]
    tokens = torch.tensor([prompt + target])
    labels = torch.tensor([[-100] * len(prompt) + target])
    return model(
        input_ids=tokens,
        labels=labels,
        past_key_values=None if production else DynamicCache.from_legacy_cache(cache),
        use_cache=not production,
    ).loss


def training_rows(split):
    if production:
        with (dataset / (split + ".jsonl")).open() as stream:
            yield from map(json.loads, stream)
    else:
        yield from rows(split)


if mode == "prepare":
    import tempfile

    model.eval()
    example = next(rows("train"))
    with torch.inference_mode():
        baseline = loss(example)
    if not torch.isfinite(baseline):
        raise RuntimeError("Initial forward pass produced nonfinite loss")
    if not prepared.exists():
        with tempfile.TemporaryDirectory(dir=local) as temp:
            stage = Path(temp) / "adapter"
            model.save_pretrained(stage)
            stage.rename(prepared)
    restored = PeftModel.from_pretrained(model.unload(), prepared, is_trainable=True)
    model = restored.eval()
    with torch.inference_mode():
        torch.testing.assert_close(loss(example), baseline)
    print(f"Verified initial adapter at {prepared}; loss={baseline.item():.4f}")
    sys.exit(0)


optimizer = torch.optim.AdamW(
    (p for p in model.parameters() if p.requires_grad), lr=0.0005
)
best = float("inf")
for epoch in range(1 if smoke else 3):
    training = list(training_rows("train"))
    random.shuffle(training)
    model.train()
    for step, row in enumerate(
        training[: 8 if mode == "pilot" else 2] if smoke else training
    ):
        value = loss(row)
        value.backward()
        optimizer.step()
        optimizer.zero_grad()
        print(epoch, step, value.item())
    model.eval()
    with torch.no_grad():
        validation = list(training_rows("val"))
        score = (
            loss(validation[0]).item()
            if smoke
            else sum(loss(row).item() for row in validation) / len(validation)
        )
        print("validation", score)
        if score < best:
            best = score
            model.save_pretrained(local / ("production-best" if production else mode if smoke else "best"))
