#!/usr/bin/env python3
"""Smoke-test the Slate ZeRO-3 configuration on one GPU.

This deliberately uses a tiny model. It verifies DeepSpeed initialization,
ZeRO-3 optimizer stepping, loss computation, and 16-bit checkpoint gathering;
it does not claim that the dense 15B model fits on one GPU.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
import torch

# Allow `deepspeed scripts/test_deepspeed_zero3_single_gpu.py` from the repo root.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from model import Config, GPT


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", default="data-48k", help="prepared data directory")
    parser.add_argument(
        "--deepspeed-config",
        default="configs/deepspeed_zero3_slate_15b.json",
    )
    parser.add_argument("--steps", type=int, default=2)
    parser.add_argument("--max-data-tokens", type=int, default=8192)
    parser.add_argument("--block-size", type=int, default=128)
    parser.add_argument("--vocab-size", type=int, default=48000)
    return parser.parse_args()


def tiny_model(args: argparse.Namespace) -> GPT:
    # Keep head dimension even so the existing RoPE implementation is valid.
    cfg = Config(
        vocab_size=args.vocab_size,
        block_size=args.block_size,
        n_layer=2,
        n_head=2,
        n_embd=128,
        rope_base=10000.0,
    )
    return GPT(cfg)


def test_batch(tokens: np.ndarray, offset: int, block_size: int) -> tuple[torch.Tensor, torch.Tensor]:
    window = tokens[offset : offset + block_size + 1].astype(np.int64, copy=False)
    x = torch.from_numpy(window[:-1]).unsqueeze(0)
    y = torch.from_numpy(window[1:]).unsqueeze(0)
    return x.cuda(non_blocking=True), y.cuda(non_blocking=True)


def main() -> None:
    args = parse_args()
    if not torch.cuda.is_available():
        raise SystemExit("CUDA is required; this smoke test is not a CPU fallback.")
    if torch.cuda.device_count() != 1:
        raise SystemExit(f"expected exactly one visible GPU, found {torch.cuda.device_count()}")
    if args.steps < 1 or args.max_data_tokens <= args.block_size + 1:
        raise SystemExit("steps must be positive and max-data-tokens must exceed block-size + 1")

    data_path = Path(args.data) / "train.bin"
    if not data_path.is_file():
        raise SystemExit(f"missing training shard: {data_path}")
    tokens = np.memmap(data_path, dtype=np.uint32, mode="r")[: args.max_data_tokens]
    if len(tokens) <= args.block_size + 1:
        raise SystemExit("selected data subset is too small for the requested block size")

    ds_config_path = Path(args.deepspeed_config)
    ds_config = json.loads(ds_config_path.read_text(encoding="utf-8"))
    if ds_config.get("zero_optimization", {}).get("stage") != 3:
        raise SystemExit("the supplied config is not ZeRO Stage 3")
    if not ds_config.get("bf16", {}).get("enabled"):
        raise SystemExit("the supplied config must enable BF16 for the cluster profile")

    # The full cluster config assumes 8 GPUs and a global batch of 256. Override
    # only the batch fields for this one-GPU smoke test.
    ds_config["train_micro_batch_size_per_gpu"] = 1
    ds_config["gradient_accumulation_steps"] = 1
    ds_config["train_batch_size"] = 1
    ds_config["steps_per_print"] = 1

    try:
        import deepspeed
    except ImportError as exc:
        raise SystemExit("DeepSpeed is required: pip install deepspeed") from exc

    model = tiny_model(args).cuda()
    engine, _, _, _ = deepspeed.initialize(
        model=model,
        model_parameters=model.parameters(),
        config=ds_config,
    )

    engine.train()
    losses: list[float] = []
    for step in range(args.steps):
        x, y = test_batch(tokens, step * args.block_size, args.block_size)
        outputs = engine(x, targets=y)
        if not isinstance(outputs, tuple) or len(outputs) != 2 or outputs[1] is None:
            raise RuntimeError("Slate model did not return (logits, loss) to DeepSpeed")
        loss = outputs[1]
        engine.backward(loss)
        engine.step()
        losses.append(float(loss.detach().cpu()))
        print(f"step={step} loss={losses[-1]:.4f}", flush=True)

    if not losses or not np.isfinite(losses[-1]):
        raise RuntimeError("DeepSpeed smoke test produced a non-finite loss")

    # This exercises ZeRO-3's safe 16-bit state gathering without writing a
    # production checkpoint or touching the 15B model artifacts.
    gathered = engine._zero3_consolidated_16bit_state_dict()
    if engine.global_rank == 0:
        if not gathered or "tok.weight" not in gathered:
            raise RuntimeError("ZeRO-3 checkpoint gathering did not return model weights")
        print(f"PASS: ZeRO-3 single-GPU smoke test; final_loss={losses[-1]:.4f}")
        print(f"gathered_parameters={len(gathered)}")


if __name__ == "__main__":
    main()
