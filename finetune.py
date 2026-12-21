"""Supervised fine-tune MyCoder on JSONL instruction examples."""
import argparse, json, random
from pathlib import Path
import torch
from tokenizers import Tokenizer
from model import GPT, Config


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, default=Path("data/instructions.jsonl"))
    ap.add_argument("--checkpoint", default="checkpoints/final.pt")
    ap.add_argument("--tokenizer", default="code_tok.json")
    ap.add_argument("--out", default="checkpoints/instruct.pt")
    ap.add_argument("--steps", type=int, default=3000)
    ap.add_argument("--batch-size", type=int, default=2)
    ap.add_argument("--lr", type=float, default=1e-5)
    ap.add_argument("--block-size", type=int, default=2048)
    args = ap.parse_args()
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    tok = Tokenizer.from_file(args.tokenizer)
    eot = tok.token_to_id("<eot>")
    examples = [json.loads(line)["text"] for line in args.data.read_text(encoding="utf-8").splitlines() if line.strip()]
    if not examples: raise SystemExit("instruction dataset is empty")

    ckpt = torch.load(args.checkpoint, map_location=device, weights_only=False)
    cfg = Config(**ckpt.get("config", {})) if isinstance(ckpt, dict) else Config(vocab_size=tok.get_vocab_size())
    model = GPT(cfg).to(device)
    model.load_state_dict(ckpt.get("model", ckpt), strict=True)
    model.train()
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=0.01)

    def make_example(text):
        # Train on the assistant completion, not on copying the user's prompt.
        marker = "<|assistant|>\n"
        pos = text.find(marker)
        prompt, answer = (text[:pos + len(marker)], text[pos + len(marker):]) if pos >= 0 else ("", text)
        p = tok.encode(prompt).ids
        a = tok.encode(answer).ids + ([eot] if eot is not None else [])
        ids, labels = (p + a)[-args.block_size:], ([-100] * len(p) + a)[-args.block_size:]
        return ids, labels

    for step in range(args.steps):
        batch = [make_example(random.choice(examples)) for _ in range(args.batch_size)]
        length = max(len(x[0]) for x in batch)
        x = torch.zeros((args.batch_size, length), dtype=torch.long, device=device)
        y = torch.full((args.batch_size, length), -100, dtype=torch.long, device=device)
        for i, (ids, labels) in enumerate(batch):
            x[i, :len(ids)] = torch.tensor(ids, device=device)
            y[i, :len(labels)] = torch.tensor(labels, device=device)
        opt.zero_grad(set_to_none=True)
        with torch.autocast(device_type=device.type, dtype=torch.bfloat16, enabled=device.type == "cuda"):
            _, loss = model(x, y)
        loss.backward(); torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0); opt.step()
        if step % 50 == 0: print(f"step {step} loss {loss.item():.4f}", flush=True)
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    torch.save({"model": model.state_dict(), "step": args.steps, "config": vars(cfg)}, args.out)
    print(f"saved {args.out}")


if __name__ == "__main__": main()
