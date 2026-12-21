import argparse
import torch
import torch.nn.functional as F
from tokenizers import Tokenizer
from model import GPT, Config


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
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    ckpt = torch.load(args.checkpoint, map_location=device)
    cfg = Config(**ckpt.get("config", {})) if isinstance(ckpt, dict) else Config()
    model = GPT(cfg).to(device)
    model.load_state_dict(ckpt.get("model", ckpt), strict=True)
    model.eval()
    tok = Tokenizer.from_file(args.tokenizer)
    if tok.get_vocab_size() != cfg.vocab_size:
        raise SystemExit(f"tokenizer/checkpoint mismatch: tokenizer={tok.get_vocab_size()} checkpoint={cfg.vocab_size}")
    eot = tok.token_to_id("<eot>")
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
