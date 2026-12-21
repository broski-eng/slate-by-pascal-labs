"""Train a byte-level BPE tokenizer on source-code files."""
from pathlib import Path
import argparse
from tokenizers import Tokenizer, models, trainers, pre_tokenizers, decoders


def iter_files(root: Path, extensions: tuple[str, ...]):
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
    ap.add_argument("--vocab-size", type=int, default=32000)
    ap.add_argument("--extensions", nargs="+", default=[".py"])
    args = ap.parse_args()
    if not args.src.exists():
        raise SystemExit(f"source directory does not exist: {args.src}")

    tokenizer = Tokenizer(models.BPE(unk_token="<unk>"))
    tokenizer.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
    tokenizer.decoder = decoders.ByteLevel()
    trainer = trainers.BpeTrainer(
        vocab_size=args.vocab_size,
        special_tokens=["<eot>", "<unk>"],
        initial_alphabet=pre_tokenizers.ByteLevel.alphabet(),
        show_progress=True,
    )
    texts = iter_files(args.src, tuple(args.extensions))
    tokenizer.train_from_iterator(texts, trainer=trainer)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    tokenizer.save(str(args.out))
    print(f"saved {args.out} with {tokenizer.get_vocab_size():,} tokens")


if __name__ == "__main__":
    main()
