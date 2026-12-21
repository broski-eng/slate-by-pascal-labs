import argparse, contextlib, json, math, os, time
import numpy as np
import torch
import torch.distributed as dist
from torch.nn.parallel import DistributedDataParallel as DDP
from model import GPT, Config


def lr_at(step, warmup, total, peak, minimum):
    if step < warmup: return peak * (step + 1) / warmup
    progress = min(1.0, (step - warmup) / max(1, total - warmup))
    return minimum + 0.5 * (1 + math.cos(math.pi * progress)) * (peak - minimum)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data")
    ap.add_argument("--out", default="checkpoints")
    ap.add_argument("--steps", type=int, default=40000)
    ap.add_argument("--micro-batch", type=int, default=2)
    ap.add_argument("--grad-accum", type=int, default=16)
    ap.add_argument("--block-size", type=int, default=2048)
    ap.add_argument("--config", default=None, help="JSON model config, e.g. configs/small.json")
    ap.add_argument("--save-every", type=int, default=2000)
    ap.add_argument("--resume", default=None)
    ap.add_argument("--no-compile", action="store_true")
    args = ap.parse_args()

    distributed = "RANK" in os.environ
    if distributed:
        dist.init_process_group(backend="nccl")
        rank, local = dist.get_rank(), int(os.environ["LOCAL_RANK"])
        torch.cuda.set_device(local)
    else:
        rank, local = 0, 0
    device = torch.device("cuda", local) if torch.cuda.is_available() else torch.device("cpu")
    use_amp = device.type == "cuda"
    torch.manual_seed(1337 + rank)
    np.random.seed(1337 + rank)

    metadata_path = os.path.join(args.data, "metadata.json")
    if not os.path.exists(metadata_path):
        raise SystemExit(f"missing data metadata: {metadata_path}; run prepare_data.py first")
    metadata = json.loads(open(metadata_path).read())
    model_args = json.loads(open(args.config).read()) if args.config else {}
    model_args["vocab_size"] = metadata["vocab_size"]
    if not args.config: model_args["block_size"] = args.block_size
    cfg = Config(**model_args)
    sequence_length = cfg.block_size
    model = GPT(cfg).to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=3e-4, betas=(0.9, 0.95), weight_decay=0.1, fused=(device.type == "cuda"))
    start = 0
    if args.resume:
        ckpt = torch.load(args.resume, map_location=device)
        model.load_state_dict(ckpt["model"] if "model" in ckpt else ckpt)
        if "optimizer" in ckpt: optimizer.load_state_dict(ckpt["optimizer"])
        start = ckpt.get("step", -1) + 1
    if args.no_compile is False and hasattr(torch, "compile") and device.type == "cuda":
        model = torch.compile(model)
    if distributed: model = DDP(model, device_ids=[local])
    raw = model.module if distributed else model

    arrays = {split: np.memmap(os.path.join(args.data, f"{split}.bin"), dtype=np.uint32, mode="r") for split in ("train", "val")}
    def batch(split):
        data = arrays[split]
        if len(data) <= sequence_length + 1:
            raise SystemExit(f"{split} shard has {len(data)} tokens; need more than {sequence_length + 1}")
        ix = np.random.randint(0, len(data) - sequence_length - 1, args.micro_batch)
        x = torch.tensor(np.stack([data[i:i+sequence_length] for i in ix]), dtype=torch.long, device=device)
        y = torch.tensor(np.stack([data[i+1:i+1+sequence_length] for i in ix]), dtype=torch.long, device=device)
        return x, y

    os.makedirs(args.out, exist_ok=True) if rank == 0 else None
    t0 = time.time()
    for step in range(start, args.steps):
        for group in optimizer.param_groups: group["lr"] = lr_at(step, 1000, args.steps, 3e-4, 3e-5)
        optimizer.zero_grad(set_to_none=True)
        for micro in range(args.grad_accum):
            x, y = batch("train")
            sync = contextlib.nullcontext() if micro == args.grad_accum - 1 else model.no_sync() if distributed else contextlib.nullcontext()
            with sync, torch.autocast(device_type=device.type, dtype=torch.bfloat16, enabled=use_amp):
                _, loss = model(x, y); (loss / args.grad_accum).backward()
        torch.nn.utils.clip_grad_norm_(raw.parameters(), 1.0)
        optimizer.step()
        if rank == 0 and step % 50 == 0:
            print(f"step {step} loss {loss.item() * args.grad_accum:.4f} lr {optimizer.param_groups[0]['lr']:.2e} time {(time.time()-t0)/60:.1f}m", flush=True)
        if rank == 0 and step > 0 and step % args.save_every == 0:
            torch.save({"model": raw.state_dict(), "optimizer": optimizer.state_dict(), "step": step, "config": vars(cfg)}, os.path.join(args.out, f"step_{step}.pt"))
    if rank == 0: torch.save({"model": raw.state_dict(), "optimizer": optimizer.state_dict(), "step": args.steps-1, "config": vars(cfg)}, os.path.join(args.out, "final.pt"))
    if distributed: dist.destroy_process_group()


if __name__ == "__main__": main()
