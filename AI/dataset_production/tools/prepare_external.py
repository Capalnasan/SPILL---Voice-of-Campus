"""Convert published source splits to supplementary JSONL. Requires pyarrow."""
import csv
import hashlib
import json
from pathlib import Path
import tempfile

import pyarrow.parquet as pq

root = Path(__file__).resolve().parents[1]
source = root / "external"
destination = root / "supplementary"
if destination.exists():
    raise SystemExit(f"Already present: {destination}")

sources = json.loads((source / "downloads.json").read_text())
for item in sources:
    with (source / item["file"]).open("rb") as stream:
        assert hashlib.file_digest(stream, "sha256").hexdigest() == item["sha256"]

def csv_records(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        for record in csv.DictReader(stream):
            yield record["text"], {"label": record["label"]}

def parquet_records(path):
    for batch in pq.ParquetFile(path).iter_batches(batch_size=512):
        for record in batch.to_pylist():
            yield record.pop("text"), record

def hate_records(ids, data):
    for key in ids:
        record = data[key]
        yield " ".join(record["post_tokens"]), record

manifest = {"purpose": "Auxiliary source tasks only", "sources": sources, "files": []}
with tempfile.TemporaryDirectory(dir=root) as temp:
    stage = Path(temp) / "supplementary"
    stage.mkdir()
    def write(repo, split, language, streams):
        path = stage / repo / (split + ".jsonl")
        path.parent.mkdir(parents=True, exist_ok=True)
        kept = skipped = 0
        with path.open("w", encoding="utf-8") as output:
            for origin, records in streams:
                for index, (text, labels) in enumerate(records, 1):
                    if not isinstance(text, str) or not text.strip():
                        skipped += 1
                        continue
                    row = dict(source=repo, source_file=origin, source_row=index,
                               split=split, lang=language, text=text, annotations=labels)
                    print(json.dumps(row, ensure_ascii=False, allow_nan=False, separators=(",", ":")), file=output)
                    kept += 1
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        manifest["files"].append(dict(file=str(path.relative_to(stage)), rows=kept,
                                      blank_skipped=skipped, sha256=digest))
        print(repo, split, kept, flush=True)

    for repo in ["readerbench/ro-fb-offense", "readerbench/ro-offense"]:
        for split in ["train", "test"]:
            name = split + ".csv"
            write(repo, split, "ro", [(name, csv_records(source / repo / name))])

    repo = "hate-alert/HateXplain"
    base = source / repo / "Data"
    data = json.loads((base / "dataset.json").read_text())
    partitions = json.loads((base / "post_id_divisions.json").read_text())
    ids = [key for group in partitions.values() for key in group]
    assert len(set(ids)) == len(ids) and set(ids) <= data.keys()
    for split, keys in partitions.items():
        write(repo, "validation" if split == "val" else split, "en",
              [("Data/dataset.json", hate_records(keys, data))])
    manifest["hatexplain_unassigned_excluded"] = len(data.keys() - set(ids))

    for repo in ["google/civil_comments", "nvidia/Nemotron-PII"]:
        base = source / repo
        for split in ["train", "validation", "test"]:
            paths = sorted((base / "data").glob(split + "-*.parquet"))
            if paths:
                write(repo, split, "en", [(str(p.relative_to(base)), parquet_records(p)) for p in paths])
    (stage / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    stage.rename(destination)
