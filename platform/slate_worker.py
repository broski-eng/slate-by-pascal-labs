#!/usr/bin/env python3
"""Low-memory JSON-line bridge for the native Slate checkpoint.

The training checkpoint is converted offline to NumPy arrays so the hosted free
container does not need to import PyTorch for every request.
"""
import json
import math
import sys
from pathlib import Path

import numpy as np
from tokenizers import Tokenizer


def fail(code, message):
    print(json.dumps({"ok": False, "code": code, "error": message}), flush=True)
    raise SystemExit(0)


def rms_norm(x, weight):
    return x * (1.0 / np.sqrt(np.mean(x * x, axis=-1, keepdims=True) + 1e-6)) * weight


def apply_rope(x, cos, sin):
    even = x[..., ::2]
    odd = x[..., 1::2]
    return np.stack((even * cos - odd * sin, even * sin + odd * cos), axis=-1).reshape(x.shape)


def softmax(values, axis=-1):
    shifted = values - np.max(values, axis=axis, keepdims=True)
    exp = np.exp(shifted)
    return exp / np.sum(exp, axis=axis, keepdims=True)


def linear(x, weight):
    return x @ weight.T


def forward(ids, weights, config):
    n_head = int(config["n_head"])
    n_embd = int(config["n_embd"])
    head_dim = n_embd // n_head
    x = weights["tok.weight"][ids].astype(np.float32, copy=True)
    length = x.shape[0]
    positions = np.arange(length, dtype=np.float32)[:, None]
    inverse = 1.0 / (float(config.get("rope_base", 10000.0)) ** (np.arange(0, head_dim, 2, dtype=np.float32) / head_dim))
    angles = positions * inverse[None, :]
    cos = np.cos(angles)[None, :, :]
    sin = np.sin(angles)[None, :, :]
    causal_mask = np.triu(np.ones((length, length), dtype=bool), k=1)

    for layer in range(int(config["n_layer"])):
        prefix = f"blocks.{layer}."
        residual = x
        y = rms_norm(x, weights[prefix + "norm1.weight"])
        qkv = linear(y, weights[prefix + "attn.qkv.weight"])
        q, k, v = np.split(qkv, 3, axis=-1)
        q = q.reshape(length, n_head, head_dim).transpose(1, 0, 2)
        k = k.reshape(length, n_head, head_dim).transpose(1, 0, 2)
        v = v.reshape(length, n_head, head_dim).transpose(1, 0, 2)
        q = apply_rope(q, cos, sin)
        k = apply_rope(k, cos, sin)
        scores = np.matmul(q, np.swapaxes(k, -1, -2)) / math.sqrt(head_dim)
        scores = np.where(causal_mask[None, :, :], -np.inf, scores)
        attention = np.matmul(softmax(scores, axis=-1), v)
        attention = attention.transpose(1, 0, 2).reshape(length, n_embd)
        x = residual + linear(attention, weights[prefix + "attn.proj.weight"])

        residual = x
        y = rms_norm(x, weights[prefix + "norm2.weight"])
        w1 = linear(y, weights[prefix + "mlp.w1.weight"])
        w3 = linear(y, weights[prefix + "mlp.w3.weight"])
        silu = (w1 / (1.0 + np.exp(-np.clip(w1, -60.0, 60.0)))) * w3
        x = residual + linear(silu, weights[prefix + "mlp.w2.weight"])

    x = rms_norm(x, weights["norm.weight"])
    return linear(x[-1:], weights["tok.weight"])[0]


def load_runtime(checkpoint_path, config_path, tokenizer_path):
    if not checkpoint_path or not checkpoint_path.endswith(".npz"):
        fail("slate_runtime_format", "Hosted Slate requires the converted NumPy weights.npz artifact.")
    try:
        config = json.loads(Path(config_path).read_text(encoding="utf-8"))
        weights_file = np.load(checkpoint_path, allow_pickle=False)
        weights = {name: weights_file[name] for name in weights_file.files}
        tokenizer = Tokenizer.from_file(tokenizer_path)
    except Exception as exc:
        fail("slate_checkpoint_load_failed", f"Slate NumPy artifacts could not be loaded: {exc}")
    required = {"tok.weight", "norm.weight"}
    required.update({f"blocks.{layer}.{part}" for layer in range(int(config["n_layer"])) for part in ("norm1.weight", "norm2.weight", "attn.qkv.weight", "attn.proj.weight", "mlp.w1.weight", "mlp.w2.weight", "mlp.w3.weight")})
    missing = sorted(required - weights.keys())
    if missing:
        fail("slate_checkpoint_load_failed", f"Slate NumPy artifact is missing arrays: {', '.join(missing[:5])}")
    if tokenizer.get_vocab_size() != int(config["vocab_size"]):
        fail("tokenizer_checkpoint_mismatch", "Tokenizer vocabulary does not match the Slate NumPy artifact.")
    return config, weights, tokenizer


def main():
    try:
        request = json.load(sys.stdin)
    except Exception as exc:
        fail("invalid_worker_request", f"Slate worker received invalid JSON: {exc}")

    config_path = request.get("config_path") or str(Path(request["checkpoint"]).with_name("config.json"))
    config, weights, tokenizer = load_runtime(request.get("checkpoint"), config_path, request.get("tokenizer"))
    messages = request.get("messages", [])
    prompt = "".join(f"<|{message['role']}|>\n{message['content']}\n<|eot|>\n" for message in messages) + "<|assistant|>\n"
    encoded = tokenizer.encode(prompt).ids
    max_new = max(1, min(int(request.get("max_new", 256)), int(config["block_size"])))
    temperature = max(float(request.get("temperature", 0.7)), 1e-5)
    top_k = max(1, int(request.get("top_k", 40)))
    eot = tokenizer.token_to_id("<|eot|>")
    rng = np.random.default_rng()
    generated = []

    try:
        ids = list(encoded)
        for _ in range(max_new):
            context = np.asarray(ids[-int(config["block_size"]):], dtype=np.int64)
            logits = forward(context, weights, config).astype(np.float64) / temperature
            k = min(top_k, logits.shape[0])
            candidates = np.argpartition(logits, -k)[-k:]
            probabilities = softmax(logits[candidates])
            token = int(rng.choice(candidates, p=probabilities))
            if eot is not None and token == eot:
                break
            generated.append(token)
            ids.append(token)
    except Exception as exc:
        fail("slate_generation_failed", f"Slate NumPy generation failed: {exc}")

    print(json.dumps({
        "ok": True,
        "completion": tokenizer.decode(generated),
        "input_tokens": len(encoded),
        "output_tokens": len(generated),
    }), flush=True)


if __name__ == "__main__":
    main()
