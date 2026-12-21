#!/usr/bin/env bash
set -Eeuo pipefail

# Prepare a reproducible 48k-token Slate corpus for 4096-token training.
# The tokenizer and shards are intentionally separate from the hosted 7,155-token artifact.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

CORPUS_DIR="${SLATE_CORPUS_DIR:-corpus}"
TOKENIZER_PATH="${SLATE_TOKENIZER_PATH:-artifacts/code_tok_48k.json}"
DATA_DIR="${SLATE_DATA_DIR:-data-48k}"
VAL_RATIO="${SLATE_VAL_RATIO:-0.02}"
SEED="${SLATE_DATA_SEED:-1337}"
CONTEXT_LENGTH=4096
VOCAB_SIZE=48000

fail() { echo "ERROR: $*" >&2; exit 2; }

[[ -d "$CORPUS_DIR" ]] || fail "corpus directory not found: $CORPUS_DIR"
[[ -f train_tokenizer.py ]] || fail "train_tokenizer.py not found"
[[ -f prepare_data.py ]] || fail "prepare_data.py not found"

if [[ "${SLATE_FORCE_REBUILD:-0}" != "1" ]]; then
  [[ ! -e "$TOKENIZER_PATH" ]] || fail "$TOKENIZER_PATH already exists; set SLATE_FORCE_REBUILD=1 to replace it"
  [[ ! -e "$DATA_DIR" ]] || fail "$DATA_DIR already exists; set SLATE_FORCE_REBUILD=1 to replace it"
fi

mkdir -p "$(dirname "$TOKENIZER_PATH")"
rm -rf "$DATA_DIR"

python3 train_tokenizer.py \
  --src "$CORPUS_DIR" \
  --out "$TOKENIZER_PATH" \
  --vocab-size "$VOCAB_SIZE" \
  --extensions \
    .py .js .ts .tsx .jsx .c .h .cpp .hpp .rs .java .go \
    .md .txt .json .yaml .yml .sql .sh

python3 prepare_data.py \
  --src "$CORPUS_DIR" \
  --tokenizer "$TOKENIZER_PATH" \
  --out "$DATA_DIR" \
  --val-ratio "$VAL_RATIO" \
  --seed "$SEED"

python3 - "$TOKENIZER_PATH" "$DATA_DIR" "$VOCAB_SIZE" "$CONTEXT_LENGTH" <<'PY'
import hashlib
import json
import sys
from pathlib import Path

from tokenizers import Tokenizer

(tokenizer_path, data_dir, expected_vocab, context_length) = sys.argv[1:]
expected_vocab = int(expected_vocab)
context_length = int(context_length)
tokenizer = Tokenizer.from_file(tokenizer_path)
actual_vocab = tokenizer.get_vocab_size()
if actual_vocab != expected_vocab:
    raise SystemExit(f'tokenizer vocabulary mismatch: expected {expected_vocab}, got {actual_vocab}')
for token in ('<|system|>', '<|user|>', '<|assistant|>', '<|tool|>', '<|end|>', '<|eot|>'):
    if tokenizer.token_to_id(token) is None:
        raise SystemExit(f'tokenizer is missing required special token: {token}')

root = Path(data_dir)
metadata_path = root / 'metadata.json'
metadata = json.loads(metadata_path.read_text())
metadata.update({
    'vocab_size': actual_vocab,
    'context_length': context_length,
    'tokenizer_sha256': hashlib.sha256(Path(tokenizer_path).read_bytes()).hexdigest(),
})
for split in ('train', 'val'):
    shard = root / f'{split}.bin'
    if not shard.is_file():
        raise SystemExit(f'missing shard: {shard}')
    token_count = shard.stat().st_size // 4
    metadata[f'{split}_tokens'] = token_count
    if token_count <= context_length + 1:
        raise SystemExit(f'{split} shard has {token_count} tokens; needs more than {context_length + 1}')
metadata_path.write_text(json.dumps(metadata, indent=2) + '\n')
print(json.dumps(metadata, indent=2))
PY

echo "Prepared Slate data: tokenizer=$TOKENIZER_PATH data=$DATA_DIR context=$CONTEXT_LENGTH vocab=$VOCAB_SIZE"
