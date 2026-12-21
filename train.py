import argparse, contextlib, json, math, os, random, time
from pathlib import Path
import numpy as np
import torch
import torch.distributed as dist
from torch.nn.parallel import DistributedDataParallel as DDP
from model import GPT, Config


def lr_at(step, warmup, total, peak, minimum):
    if step < warmup: return peak * (step + 1) / warmup
    progress = min(1.0, (step - warmup) / max(1, total - warmup))
    return minimum + 0.5 * (1 + math.cos(math.pi * progress)) * (peak - minimum)


def unwrap_model(model):
    """Return the ordinary module, regardless of DDP/torch.compile wrapping."""
    while hasattr(model, "module"):
        model = model.module
    if hasattr(model, "_orig_mod"):
        model = model._orig_mod
    return model


def capture_rng_state():
    return {
        "python": random.getstate(),
        "numpy": np.random.get_state(),
        "torch": torch.get_rng_state(),
        "cuda": torch.cuda.get_rng_state_all() if torch.cuda.is_available() else None,
    }


def restore_rng_state(state):
    if not state: return
    random.setstate(state["python"])
    np.random.set_state(state["numpy"])
    torch.set_rng_state(state["torch"])
    if state.get("cuda") is not None and torch.cuda.is_available():
        torch.cuda.set_rng_state_all(state["cuda"])


def atomic_save(payload, path):
    path = Path(path); tmp = path.with_suffix(path.suffix + ".tmp")
    torch.save(payload, tmp)
    os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data")
    ap.add_argument("--out", default="checkpoints")
    ap.add_argument("--steps", type=int, default=40000)
    ap.add_argument("--micro-batch", type=int, default=2)
    ap.add_argument("--grad-accum", type=int, default=16)
    ap.add_argument("--block-size", type=int, default=2048)
    ap.add_argument("--config", default=None, help="JSON model config, e.g. configs/small.json")
    ap.add_argument("--save-every", type=int, default=500, help="numbered checkpoint interval")
    ap.add_argument("--latest-every", type=int, default=50, help="atomic recovery checkpoint interval")
    ap.add_argument("--eval-every", type=int, default=500)
    ap.add_argument("--eval-steps", type=int, default=10)
    ap.add_argument("--resume", default=None)
    ap.add_argument("--no-compile", action="store_true")
    args = ap.parse_args()
    if args.save_every < 1 or args.latest_every < 1 or args.eval_every < 1:
        raise SystemExit("checkpoint and evaluation intervals must be positive")

    distributed = "RANK" in os.environ
    if distributed:
        dist.init_process_group(backend="nccl")
        rank, local = dist.get_rank(), int(os.environ["LOCAL_RANK"])
        torch.cuda.set_device(local)
    else:
        rank, local = 0, 0
    device = torch.device("cuda", local) if torch.cuda.is_available() else torch.device("cpu")
    use_amp = device.type == "cuda"
    seed = 1337 + rank
    random.seed(seed); torch.manual_seed(seed); np.random.seed(seed)

    metadata_path = os.path.join(args.data, "metadata.json")
    if not os.path.exists(metadata_path):
        raise SystemExit(f"missing data metadata: {metadata_path}; run prepare_data.py first")
    metadata = json.loads(Path(metadata_path).read_text())
    model_args = json.loads(Path(args.config).read_text()) if args.config else {}
    model_args["vocab_size"] = metadata["vocab_size"]
    if not args.config: model_args["block_size"] = args.block_size
    cfg = Config(**model_args)
    sequence_length = cfg.block_size
    base_model = GPT(cfg).to(device)
    optimizer = torch.optim.AdamW(base_model.parameters(), lr=3e-4, betas=(0.9, 0.95), weight_decay=0.1, fused=(device.type == "cuda"))
    start = 0
    if args.resume:
        resume_path = Path(args.resume)
        if not resume_path.is_file(): raise SystemExit(f"resume checkpoint not found: {resume_path}")
        ckpt = torch.load(resume_path, map_location=device, weights_only=False)
        if "model" not in ckpt or "config" not in ckpt: raise SystemExit("resume checkpoint lacks model/config metadata")
        if ckpt["config"] != vars(cfg): raise SystemExit("resume checkpoint architecture does not match the current config")
        base_model.load_state_dict(ckpt["model"], strict=True)
        if "optimizer" in ckpt: optimizer.load_state_dict(ckpt["optimizer"])
        start = ckpt.get("step", -1) + 1
        states = ckpt.get("rng_states", [])
        if states: restore_rng_state(states[min(rank, len(states) - 1)])

    model = base_model
    if not args.no_compile and hasattr(torch, "compile") and device.type == "cuda": model = torch.compile(model)
    if distributed: model = DDP(model, device_ids=[local])
    raw = unwrap_model(model)
    arrays = {}
    for split in ("train", "val"):
        path = os.path.join(args.data, f"{split}.bin")
        if not os.path.exists(path): raise SystemExit(f"missing {split} shard: {path}")
        arrays[split] = np.memmap(path, dtype=np.uint32, mode="r")

    def batch(split):
        data = arrays[split]
        if len(data) <= sequence_length + 1: raise SystemExit(f"{split} shard has {len(data)} tokens; need more than {sequence_length + 1}")
        ix = np.random.randint(0, len(data) - sequence_length - 1, args.micro_batch)
        x = torch.tensor(np.stack([data[i:i+sequence_length] for i in ix]), dtype=torch.long, device=device)
        y = torch.tensor(np.stack([data[i+1:i+1+sequence_length] for i in ix]), dtype=torch.long, device=device)
        return x, y

    def validation_loss():
        model.eval(); total = torch.zeros(1, device=device)
        with torch.no_grad():
            for _ in range(args.eval_steps):
                x, y = batch("val")
                with torch.autocast(device_type=device.type, dtype=torch.bfloat16, enabled=use_amp):
                    _, loss = model(x, y)
                total += loss.detach()
        if distributed: dist.all_reduce(total, op=dist.ReduceOp.SUM); total /= dist.get_world_size()
        model.train(); return (total / args.eval_steps).item()

    def checkpoint_payload(step):
        states = [capture_rng_state()]
        if distributed:
            gathered = [None] * dist.get_world_size(); dist.all_gather_object(gathered, states[0]); states = gathered
        return {"model": raw.state_dict(), "optimizer": optimizer.state_dict(), "step": step, "config": vars(cfg), "rng_states": states, "data_metadata": metadata}

    if rank == 0: os.makedirs(args.out, exist_ok=True)
    if distributed: dist.barrier()
    t0 = time.time()
    for step in range(start, args.steps):
        for group in optimizer.param_groups: group["lr"] = lr_at(step, 1000, args.steps, 3e-4, 3e-5)
        optimizer.zero_grad(set_to_none=True)
        for micro in range(args.grad_accum):
            x, y = batch("train")
            sync = contextlib.nullcontext() if micro == args.grad_accum - 1 else model.no_sync() if distributed else contextlib.nullcontext()
            with sync, torch.autocast(device_type=device.type, dtype=torch.bfloat16, enabled=use_amp):
                _, loss = model(x, y); (loss / args.grad_accum).backward()
        torch.nn.utils.clip_grad_norm_(raw.parameters(), 1.0); optimizer.step()
        if rank == 0 and step % 50 == 0: print(f"step {step} train_loss {loss.item() * args.grad_accum:.4f} lr {optimizer.param_groups[0]['lr']:.2e} time {(time.time()-t0)/60:.1f}m", flush=True)
        if step > 0 and step % args.eval_every == 0:
            val = validation_loss()
            if rank == 0: print(f"step {step} val_loss {val:.4f}", flush=True)
        if step > 0 and step % args.latest_every == 0:
            payload = checkpoint_payload(step)
            if rank == 0: atomic_save(payload, os.path.join(args.out, "latest.pt"))
        if step > 0 and step % args.save_every == 0:
            payload = checkpoint_payload(step)
            if rank == 0: atomic_save(payload, os.path.join(args.out, f"step_{step}.pt"))
    payload = checkpoint_payload(args.steps - 1)
    if rank == 0: atomic_save(payload, os.path.join(args.out, "final.pt"))
    if distributed: dist.destroy_process_group()


if __name__ == "__main__": main()
