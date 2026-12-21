import argparse
from pathlib import Path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("prompt", nargs="?", default="def fizzbuzz(n):\n")
    ap.add_argument("--checkpoint", default="checkpoints/final.pt")
    ap.add_argument("--tokenizer", default="code_tok.json")
    ap.add_argument("--max-new", type=int, default=400)
    ap.add_argument("--temperature", type=float, default=0.7)
    ap.add_argument("--top-k", type=int, default=40)
    ap.add_argument("--greedy", action="store_true")
    args = ap.parse_args()
    try:
        import torch
        import torch.nn.functional as F
        from tokenizers import Tokenizer
        from model import GPT, Config
    except ImportError as exc:
        raise SystemExit(f"generation unavailable: missing dependency ({exc}). Install: pip install torch tokenizers")
    checkpoint_path, tokenizer_path = Path(args.checkpoint), Path(args.tokenizer)
    if not checkpoint_path.is_file(): raise SystemExit(f"missing checkpoint: {checkpoint_path}")
    if not tokenizer_path.is_file(): raise SystemExit(f"missing tokenizer: {tokenizer_path}")
    if args.max_new < 1: raise SystemExit("--max-new must be positive")
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    try:
        ckpt = torch.load(checkpoint_path, map_location=device, weights_only=False)
    except Exception as exc:
        raise SystemExit(f"could not load checkpoint {checkpoint_path}: {exc}")
    if not isinstance(ckpt, dict) or "model" not in ckpt:
        raise SystemExit("checkpoint must contain a 'model' state dictionary")
    if "config" not in ckpt:
        raise SystemExit("checkpoint is missing 'config'; cannot safely determine the model architecture")
    try:
        cfg = Config(**ckpt["config"])
    except Exception as exc:
        raise SystemExit(f"invalid checkpoint architecture config: {exc}")
    try:
        tok = Tokenizer.from_file(str(tokenizer_path))
    except Exception as exc:
        raise SystemExit(f"could not load tokenizer {tokenizer_path}: {exc}")
    if tok.get_vocab_size() != cfg.vocab_size:
        raise SystemExit(f"tokenizer/checkpoint mismatch: tokenizer={tok.get_vocab_size()} checkpoint={cfg.vocab_size}")
    model = GPT(cfg).to(device)
    try:
        model.load_state_dict(ckpt["model"], strict=True)
    except RuntimeError as exc:
        raise SystemExit(f"checkpoint state-dict is incompatible with its config: {exc}")
    model.eval()
    eot = tok.token_to_id("<|eot|>") or tok.token_to_id("<eot>")
    ids = torch.tensor([tok.encode(args.prompt).ids], dtype=torch.long, device=device)
    with torch.inference_mode():
        for _ in range(args.max_new):
            with torch.autocast(device_type=device.type, dtype=torch.bfloat16, enabled=device.type == "cuda"):
                logits, _ = model(ids[:, -cfg.block_size:])
            logits = logits[:, -1, :].float()
            if args.greedy:
                nxt = logits.argmax(-1, keepdim=True)
            else:
                logits /= max(args.temperature, 1e-5)
                k = min(args.top_k, logits.size(-1))
                threshold = torch.topk(logits, k).values[:, -1, None]
                logits = logits.masked_fill(logits < threshold, float("-inf"))
                nxt = torch.multinomial(F.softmax(logits, dim=-1), 1)
            if eot is not None and nxt.item() == eot: break
            ids = torch.cat((ids, nxt), dim=1)
    print(tok.decode(ids[0].tolist()))


if __name__ == "__main__": main()
