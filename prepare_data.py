"""Tokenize source files into train.bin and val.bin."""
from pathlib import Path
import argparse, json
import numpy as np
from tokenizers import Tokenizer


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", type=Path, default=Path("corpus"))
    ap.add_argument("--tokenizer", type=Path, default=Path("code_tok.json"))
    ap.add_argument("--out", type=Path, default=Path("data"))
    ap.add_argument("--val-ratio", type=float, default=0.02)
    args = ap.parse_args()
    tok = Tokenizer.from_file(str(args.tokenizer))
    eot = tok.token_to_id("<eot>")
    if eot is None:
        raise SystemExit("tokenizer is missing the <eot> token")
    files = sorted(args.src.rglob("*.py"))
    if not files:
        raise SystemExit(f"no Python files found under {args.src}")
    split = max(1, int(len(files) * args.val_ratio)) if len(files) > 1 else 0
    val_files, train_files = files[:split], files[split:]
    args.out.mkdir(parents=True, exist_ok=True)

    def encode(paths, name):
        total = 0
        with (args.out / name).open("wb") as out:
            for path in paths:
                ids = tok.encode(path.read_text(encoding="utf-8", errors="ignore")).ids
                np.asarray(ids + [eot], dtype=np.uint32).tofile(out)
                total += len(ids) + 1
        return total

    train_n, val_n = encode(train_files, "train.bin"), encode(val_files, "val.bin")
    (args.out / "metadata.json").write_text(json.dumps({"vocab_size": tok.get_vocab_size(), "train_tokens": train_n, "val_tokens": val_n}, indent=2))
    print(f"train: {train_n:,} tokens | validation: {val_n:,} tokens")


if __name__ == "__main__":
    main()
