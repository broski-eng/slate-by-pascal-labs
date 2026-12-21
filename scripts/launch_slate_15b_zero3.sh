#!/usr/bin/env bash
set -Eeuo pipefail

# Dense Slate 15B-class training launcher.
# Expected environment: one node with 8 CUDA GPUs, preferably 80GB each.
# This launcher intentionally refuses to call the current DDP-only train.py.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

GPUS="${SLATE_GPUS:-8}"
MASTER_ADDR="${MASTER_ADDR:-127.0.0.1}"
MASTER_PORT="${MASTER_PORT:-29500}"
NNODES="${NNODES:-1}"
NODE_RANK="${NODE_RANK:-0}"
DATA_DIR="${SLATE_DATA_DIR:-data-48k}"
OUTPUT_DIR="${SLATE_OUTPUT_DIR:-checkpoints/slate-dense-15b}"
MODEL_CONFIG="${SLATE_MODEL_CONFIG:-configs/slate-dense-15b.json}"
DEEPSPEED_CONFIG="${SLATE_DEEPSPEED_CONFIG:-configs/deepspeed_zero3_slate_15b.json}"
TRAIN_ENTRYPOINT="${SLATE_TRAIN_ENTRYPOINT:-train_deepspeed.py}"
STEPS="${SLATE_STEPS:-200000}"
MICRO_BATCH="${SLATE_MICRO_BATCH:-1}"
GRAD_ACCUM="${SLATE_GRAD_ACCUM:-32}"
BLOCK_SIZE="${SLATE_BLOCK_SIZE:-4096}"

fail() { echo "ERROR: $*" >&2; exit 2; }

[[ -f "$MODEL_CONFIG" ]] || fail "missing model config: $MODEL_CONFIG"
[[ -f "$DEEPSPEED_CONFIG" ]] || fail "missing DeepSpeed config: $DEEPSPEED_CONFIG"
[[ -f "$TRAIN_ENTRYPOINT" ]] || fail "missing DeepSpeed-aware trainer: $TRAIN_ENTRYPOINT (the current train.py is DDP-only)"
[[ -d "$DATA_DIR" ]] || fail "missing tokenized data directory: $DATA_DIR"
command -v deepspeed >/dev/null 2>&1 || fail "deepspeed is not installed; run pip install deepspeed"
command -v nvidia-smi >/dev/null 2>&1 || fail "nvidia-smi is unavailable; this launcher requires CUDA GPUs"

GPU_COUNT="$(nvidia-smi --query-gpu=name --format=csv,noheader | wc -l | tr -d ' ')"
[[ "$GPU_COUNT" == "$GPUS" ]] || fail "expected $GPUS visible GPUs, found $GPU_COUNT"

python3 - "$MODEL_CONFIG" "$DEEPSPEED_CONFIG" "$BLOCK_SIZE" "$MICRO_BATCH" "$GRAD_ACCUM" <<'PY'
import json, sys
model=json.load(open(sys.argv[1]))
ds=json.load(open(sys.argv[2]))
assert model == {
  'vocab_size': 48000, 'block_size': 4096, 'n_layer': 40,
  'n_head': 40, 'n_embd': 5120, 'rope_base': 10000.0,
}, f'unexpected model config: {model}'
assert ds['zero_optimization']['stage'] == 3
assert ds['bf16']['enabled'] is True
assert int(sys.argv[3]) == model['block_size']
assert int(sys.argv[4]) == ds['train_micro_batch_size_per_gpu']
assert int(sys.argv[5]) == ds['gradient_accumulation_steps']
print('model, ZeRO-3, batch, and context settings validated')
PY

mkdir -p "$OUTPUT_DIR"
export CUDA_DEVICE_MAX_CONNECTIONS="${CUDA_DEVICE_MAX_CONNECTIONS:-1}"
export PYTHONUNBUFFERED=1

# For one 8-GPU node. For multi-node runs, set NNODES, NODE_RANK,
# MASTER_ADDR, and MASTER_PORT in the environment on every node.
deepspeed \
  --num_nodes "$NNODES" \
  --num_gpus "$GPUS" \
  --master_addr "$MASTER_ADDR" \
  --master_port "$MASTER_PORT" \
  --node_rank "$NODE_RANK" \
  "$TRAIN_ENTRYPOINT" \
  --data "$DATA_DIR" \
  --out "$OUTPUT_DIR" \
  --steps "$STEPS" \
  --micro-batch "$MICRO_BATCH" \
  --grad-accum "$GRAD_ACCUM" \
  --block-size "$BLOCK_SIZE" \
  --config "$MODEL_CONFIG" \
  --deepspeed-config "$DEEPSPEED_CONFIG" \
  --save-every 1000 \
  --latest-every 100 \
  --eval-every 1000 \
  --eval-steps 20 \
  --no-compile
