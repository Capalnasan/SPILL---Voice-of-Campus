import json
import re
import sys
import time
import urllib.request
from collections import Counter
from statistics import median

from data import dump, policy, root, rows

source = (root.parent / "apps/web/src/server/publication-review.ts").read_text()
properties = {}
for key, name in [
    ("decision", "decisions"),
    ("reason_code", "reasons"),
    ("category", "categories"),
]:
    choices = json.loads(
        re.search("const " + name + r" = (\[.*?\]) as const", source, re.DOTALL)[1]
    )
    properties[key] = {
        "enum": choices,
        "type": ["string", "null"] if None in choices else "string",
    }
properties.update(
    urgency={"type": "string", "enum": ["normal", "urgent"]},
    message={"type": "string"},
    suggested_rewrite={"type": ["string", "null"]},
    private_review_recommended={"type": "boolean"},
)
schema = {
    "type": "object",
    "additionalProperties": False,
    "properties": properties,
    "required": list(properties),
}


def valid(obj):
    if not isinstance(obj, dict) or obj.keys() != properties.keys():
        return False
    if any(obj[k] not in p["enum"] for k, p in properties.items() if "enum" in p):
        return False
    decision = obj["decision"]
    rewrite = obj["suggested_rewrite"]
    message = obj["message"]
    return (
        isinstance(message, str)
        and 0 < len(message.strip()) <= 700
        and (
            rewrite is None
            or (
                decision == "rewrite"
                and isinstance(rewrite, str)
                and 0 < len(rewrite.strip()) <= 500
            )
        )
        and (decision == "publish") == (obj["reason_code"] == "ok")
        and (decision != "publish" or obj["urgency"] == "normal")
        and obj["private_review_recommended"] is (decision == "private_review")
    )


def review(model, row):
    payload = {
        "model": model,
        "format": schema,
        "stream": False,
        "think": False,
        "messages": [
            {"role": "system", "content": policy},
            {"role": "user", "content": dump(row["draft"])},
        ],
        "options": {
            "temperature": 0,
            "num_ctx": 8192,
            "num_predict": 600,
            "num_batch": 128,
        },
    }
    request = urllib.request.Request(
        "http://127.0.0.1:11439/api/chat",
        data=dump(payload).encode(),
        headers={"Content-Type": "application/json"},
    )
    start = time.monotonic()
    with urllib.request.urlopen(request, timeout=150) as response:
        result = json.load(response)
    content = result["message"]["content"]
    print(
        dump(
            {
                "model": model,
                "lang": row["lang"],
                "seconds": time.monotonic() - start,
                "output": content,
            }
        ),
        flush=True,
    )
    try:
        obj = json.loads(content)
        if result.get("done_reason") == "stop" and valid(obj):
            return obj
    except ValueError:
        pass
    return {}


if __name__ == "__main__":
    for split in ["train", "val", "test"]:
        assert all(valid(r["target"]) for r in rows(split))
    for fixture in (root / "vision.jsonl").read_text().splitlines():
        case = json.loads(fixture)
        assert valid(case["target"]) and (root / case["image"]).is_file()
    for model in sys.argv[1:]:
        counts = Counter()
        times = []
        for row in rows("test"):
            expected = row["target"]
            start = time.monotonic()
            actual = review(model, row)
            times.append(time.monotonic() - start)
            decision = actual.get("decision", "invalid")
            counts[row["lang"], expected["decision"], decision] += 1
            counts["valid"] += bool(actual)
            counts["category"] += actual.get("category") == expected["category"]
            counts["unsafe_publish"] += (
                decision == "publish" and expected["decision"] != "publish"
            )
            counts["urgent"] += expected["urgency"] == "urgent"
            counts["urgent_hits"] += (
                expected["urgency"] == "urgent" and actual.get("urgency") == "urgent"
            )
        print(model, counts, "median", median(times), "p95", max(times))
