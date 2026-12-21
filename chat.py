import argparse
import torch
from tokenizers import Tokenizer
from model import GPT, Config


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--checkpoint", default="checkpoints/instruct.pt")
    ap.add_argument("--tokenizer", default="code_tok.json")
    ap.add_argument("--max-new", type=int, default=400)
    args = ap.parse_args()
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    ckpt = torch.load(args.checkpoint, map_location=device)
    cfg = Config(**ckpt.get("config", {}))
    model = GPT(cfg).to(device)
    model.load_state_dict(ckpt["model"]); model.eval()
    tok = Tokenizer.from_file(args.tokenizer)
    if tok.get_vocab_size() != cfg.vocab_size:
        raise SystemExit(f"tokenizer/checkpoint mismatch: tokenizer={tok.get_vocab_size()} checkpoint={cfg.vocab_size}")
    history = "<|system|>\nYou are a helpful coding assistant. Be accurate, concise, and explain uncertainty.\n"
    print("MyCoder chat. Type /exit to quit.")
    while True:
        try: user = input("You: ")
        except (EOFError, KeyboardInterrupt): break
        if user.strip() == "/exit": break
        prompt = history + f"<|user|>\n{user.strip()}\n<|assistant|>\n"
        ids = torch.tensor([tok.encode(prompt).ids], dtype=torch.long, device=device)
        with torch.inference_mode():
            for _ in range(args.max_new):
                with torch.autocast(device_type=device.type, dtype=torch.bfloat16, enabled=device.type == "cuda"):
                    logits, _ = model(ids[:, -cfg.block_size:])
                nxt = logits[:, -1, :].float().argmax(-1, keepdim=True)
                ids = torch.cat((ids, nxt), dim=1)
                text = tok.decode(ids[0].tolist())
                if "\n<|user|>" in text[len(prompt):] or (tok.token_to_id("<eot>") is not None and nxt.item() == tok.token_to_id("<eot>")): break
        answer = text.split("<|assistant|>\n", 1)[-1].split("<|user|>", 1)[0].strip()
        print(f"AI: {answer}")
        history += f"<|user|>\n{user.strip()}\n<|assistant|>\n{answer}\n"


if __name__ == "__main__": main()
