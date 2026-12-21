"""Smoke tests for a trained Slate tokenizer.
Run: python test_tokenizer.py --tokenizer code_tok_48k.json
"""
from pathlib import Path
import argparse
from tokenizers import Tokenizer

SPECIAL = ["<|system|>", "<|user|>", "<|assistant|>", "<|tool|>", "<|end|>", "<|eot|>", "<unk>"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tokenizer", type=Path, required=True)
    args = ap.parse_args()
    tok = Tokenizer.from_file(str(args.tokenizer))
    missing = [token for token in SPECIAL if tok.token_to_id(token) is None]
    if missing: raise SystemExit(f"missing special tokens: {missing}")
    samples = ["def hello(name):\n    return f'Hello, {name}'", "<|user|>\nExplain attention.\n<|assistant|>\n"]
    for sample in samples:
        ids = tok.encode(sample).ids
        if not ids or tok.decode(ids) == "": raise SystemExit("encode/decode failed")
    print(f"PASS vocabulary={tok.get_vocab_size():,} special_tokens={len(SPECIAL)}")


if __name__ == "__main__": main()
