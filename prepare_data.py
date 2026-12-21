"""Tokenize a deduplicated corpus into reproducible train/validation shards."""
from pathlib import Path
import argparse, hashlib, json
import numpy as np
from tokenizers import Tokenizer


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", type=Path, default=Path("corpus"))
    ap.add_argument("--tokenizer", type=Path, default=Path("code_tok.json"))
    ap.add_argument("--out", type=Path, default=Path("data"))
    ap.add_argument("--val-ratio", type=float, default=0.02)
    ap.add_argument("--seed", type=int, default=1337)
    args = ap.parse_args()
    if not 0 < args.val_ratio < 1: raise SystemExit("--val-ratio must be between 0 and 1")
    tok = Tokenizer.from_file(str(args.tokenizer))
    required = ["<|system|>", "<|user|>", "<|assistant|>", "<|tool|>", "<|end|>"]
    missing = [x for x in required if tok.token_to_id(x) is None]
    if missing: raise SystemExit(f"tokenizer is missing special tokens: {missing}")
    eot = tok.token_to_id("<|eot|>")
    if eot is None: eot = tok.token_to_id("<eot>")
    if eot is None: raise SystemExit("tokenizer is missing <|eot|> (or legacy <eot>)")
    files = sorted(args.src.rglob("*"))
    files = [p for p in files if p.is_file() and p.suffix.lower() in {".py", ".js", ".ts", ".tsx", ".jsx", ".c", ".h", ".cpp", ".hpp", ".rs", ".java", ".go", ".md", ".txt", ".json", ".yaml", ".yml", ".sql", ".sh"}]
    if not files: raise SystemExit(f"no supported source files found under {args.src}")
    records, seen = [], set()
    for path in files:
        try: text = path.read_text(encoding="utf-8", errors="strict").strip()
        except (OSError, UnicodeError): continue
        digest = hashlib.sha256(text.encode()).hexdigest()
        if text and digest not in seen:
            seen.add(digest); records.append((digest, text))
    # Hash assignment is randomized and stable across machines and file ordering.
    records.sort(key=lambda item: hashlib.sha256(f"{args.seed}:{item[0]}".encode()).hexdigest())
    val_count = max(1, int(len(records) * args.val_ratio)) if len(records) > 1 else 0
    val_records, train_records = records[:val_count], records[val_count:]
    args.out.mkdir(parents=True, exist_ok=True)

    def encode(records, name):
        total = 0
        with (args.out / name).open("wb") as out:
            for _, text in records:
                ids = tok.encode(text).ids + [eot]
                np.asarray(ids, dtype=np.uint32).tofile(out); total += len(ids)
        return total

    train_n, val_n = encode(train_records, "train.bin"), encode(val_records, "val.bin")
    meta = {"tokenizer": str(args.tokenizer), "tokenizer_sha256": hashlib.sha256(args.tokenizer.read_bytes()).hexdigest(), "vocab_size": tok.get_vocab_size(), "seed": args.seed, "train_documents": len(train_records), "val_documents": len(val_records), "train_tokens": train_n, "val_tokens": val_n}
    (args.out / "metadata.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(json.dumps(meta, indent=2))


if __name__ == "__main__": main()
