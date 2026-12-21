#!/usr/bin/env python3
"""JSON-line bridge for the existing Slate model; invoked only by the API provider."""
import json
import sys


def fail(code, message):
    print(json.dumps({"ok": False, "code": code, "error": message}), flush=True)
    raise SystemExit(0)


def main():
    try:
        request = json.load(sys.stdin)
        import torch
        from tokenizers import Tokenizer
        sys.path.insert(0, request.get("slate_root", "/home/ubuntu/mycoder"))
        from model import GPT, Config
    except Exception as exc:
        fail("slate_dependencies_unavailable", f"Slate dependencies could not be loaded: {exc}")

    checkpoint_path = request.get("checkpoint")
    tokenizer_path = request.get("tokenizer")
    try:
        checkpoint = torch.load(checkpoint_path, map_location="cpu", weights_only=False)
        config = Config(**checkpoint["config"])
        tokenizer = Tokenizer.from_file(tokenizer_path)
        if tokenizer.get_vocab_size() != config.vocab_size:
            fail("tokenizer_checkpoint_mismatch", "Tokenizer vocabulary does not match the Slate checkpoint.")
        model = GPT(config)
        model.load_state_dict(checkpoint["model"], strict=True)
        device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        model.to(device).eval()
    except Exception as exc:
        fail("slate_checkpoint_load_failed", f"Slate checkpoint could not be loaded: {exc}")

    messages = request.get("messages", [])
    prompt_parts = []
    for message in messages:
        role = message["role"]
        prompt_parts.append(f"<|{role}|>\n{message['content']}\n<|eot|>\n")
    prompt_parts.append("<|assistant|>\n")
    prompt = "".join(prompt_parts)
    encoded = tokenizer.encode(prompt).ids
    ids = torch.tensor([encoded], dtype=torch.long, device=device)
    max_new = int(request.get("max_new", 256))
    temperature = max(float(request.get("temperature", 0.7)), 1e-5)
    top_k = max(1, int(request.get("top_k", 40)))
    eot = tokenizer.token_to_id("<|eot|>")
    generated = []

    try:
        with torch.inference_mode():
            for _ in range(max_new):
                with torch.autocast(device_type=device.type, dtype=torch.bfloat16, enabled=device.type == "cuda"):
                    logits, _ = model(ids[:, -config.block_size:])
                logits = logits[:, -1, :].float() / temperature
                k = min(top_k, logits.size(-1))
                threshold = torch.topk(logits, k).values[:, -1, None]
                logits = logits.masked_fill(logits < threshold, float("-inf"))
                next_id = torch.multinomial(torch.softmax(logits, dim=-1), 1)
                token = int(next_id.item())
                if eot is not None and token == eot:
                    break
                generated.append(token)
                ids = torch.cat((ids, next_id), dim=1)
    except Exception as exc:
        fail("slate_generation_failed", f"Slate generation failed: {exc}")

    completion = tokenizer.decode(generated)
    print(json.dumps({
        "ok": True,
        "completion": completion,
        "input_tokens": len(encoded),
        "output_tokens": len(generated),
    }), flush=True)


if __name__ == "__main__":
    main()
