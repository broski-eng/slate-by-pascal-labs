"""Validate Slate inference artifacts without generating text.

This separates loading validation from actual inference validation.
"""
import argparse, json
from pathlib import Path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--checkpoint", default="checkpoints/final.pt")
    ap.add_argument("--tokenizer", default="code_tok.json")
    args = ap.parse_args()
    try:
        import torch
        from tokenizers import Tokenizer
        from model import GPT, Config
    except ImportError as exc:
        raise SystemExit(f"loading validation unavailable: missing dependency ({exc}). Install: pip install torch tokenizers")
    checkpoint = Path(args.checkpoint)
    tokenizer_path = Path(args.tokenizer)
    if not checkpoint.is_file(): raise SystemExit(f"missing checkpoint: {checkpoint}")
    if not tokenizer_path.is_file(): raise SystemExit(f"missing tokenizer: {tokenizer_path}")
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    ckpt = torch.load(checkpoint, map_location=device, weights_only=False)
    if not isinstance(ckpt, dict) or "model" not in ckpt:
        raise SystemExit("checkpoint must be a Slate checkpoint containing 'model' and 'config'")
    if "config" not in ckpt: raise SystemExit("checkpoint is missing architecture config")
    cfg = Config(**ckpt["config"])
    tok = Tokenizer.from_file(str(tokenizer_path))
    if tok.get_vocab_size() != cfg.vocab_size:
        raise SystemExit(f"tokenizer/checkpoint mismatch: tokenizer={tok.get_vocab_size()} checkpoint={cfg.vocab_size}")
    model = GPT(cfg).to(device)
    missing, unexpected = model.load_state_dict(ckpt["model"], strict=False)
    if missing or unexpected:
        raise SystemExit(f"state-dict mismatch: missing={missing} unexpected={unexpected}")
    print(json.dumps({"status": "loading-pass", "device": str(device), "vocab_size": cfg.vocab_size, "block_size": cfg.block_size, "parameters": sum(p.numel() for p in model.parameters())}, indent=2))


if __name__ == "__main__": main()
