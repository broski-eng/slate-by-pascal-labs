"""Train a versioned byte-level BPE tokenizer for Slate."""
from pathlib import Path
import argparse
import hashlib
import json
from tokenizers import Tokenizer, models, trainers, pre_tokenizers, decoders

SPECIAL_TOKENS = [
    "<|system|>", "<|user|>", "<|assistant|>", "<|tool|>",
    "<|end|>", "<|eot|>", "<unk>",
]


def iter_files(root: Path, extensions: tuple[str, ...]):
    if root.is_file() and root.suffix == ".jsonl":
        with root.open(encoding="utf-8") as handle:
            for line in handle:
                if line.strip():
                    row = json.loads(line)
                    if isinstance(row, dict) and isinstance(row.get("text"), str):
                        yield row["text"]
        return
    for ext in extensions:
        for path in sorted(root.rglob(f"*{ext}")):
            if path.is_file():
                try:
                    yield path.read_text(encoding="utf-8", errors="ignore")
                except OSError as exc:
                    print(f"warning: skipping {path}: {exc}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", type=Path, default=Path("corpus"))
    ap.add_argument("--out", type=Path, default=Path("code_tok.json"))
    ap.add_argument("--vocab-size", type=int, choices=[32000, 48000, 64000], default=48000)
    ap.add_argument("--extensions", nargs="+", default=[".py"])
    args = ap.parse_args()
    if not args.src.exists():
        raise SystemExit(f"source path does not exist: {args.src}")

    tokenizer = Tokenizer(models.BPE(unk_token="<unk>"))
    tokenizer.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
    tokenizer.decoder = decoders.ByteLevel()
    trainer = trainers.BpeTrainer(
        vocab_size=args.vocab_size,
        special_tokens=SPECIAL_TOKENS,
        initial_alphabet=pre_tokenizers.ByteLevel.alphabet(),
        show_progress=True,
    )
    tokenizer.train_from_iterator(iter_files(args.src, tuple(args.extensions)), trainer=trainer)
    for token in SPECIAL_TOKENS:
        if tokenizer.token_to_id(token) is None:
            raise RuntimeError(f"special token missing after training: {token}")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    tokenizer.save(str(args.out))
    digest = hashlib.sha256(args.out.read_bytes()).hexdigest()
    metadata = {
        "tokenizer_version": "slate-bpe-v2",
        "requested_vocab_size": args.vocab_size,
        "actual_vocab_size": tokenizer.get_vocab_size(),
        "special_tokens": SPECIAL_TOKENS,
        "sha256": digest,
    }
    args.out.with_suffix(args.out.suffix + ".metadata.json").write_text(
        json.dumps(metadata, indent=2), encoding="utf-8"
    )
    print(f"saved {args.out} with {tokenizer.get_vocab_size():,} tokens")


if __name__ == "__main__":
    main()
