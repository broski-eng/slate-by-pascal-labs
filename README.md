# Slate by Pascal Labs

A compact decoder-only code model based on a byte-level BPE tokenizer and a GPT-style transformer.

This repository is the experimental training code for **Slate by Pascal Labs**.

## Pascal Labs developer platform

The secure API, developer console, account/key management, usage tracking, deployment recipe, and public-source company strategy are available in [`platform/`](platform/README.md). The platform preserves this repository's Slate model architecture and refuses to claim native inference when a compatible checkpoint or tokenizer is unavailable.

## Important reality check

A 1B-parameter model needs substantial data, GPU memory, training time, and evaluation. This project is a strong educational and experimental foundation, not an instant replacement for frontier models. Start with a smaller configuration while testing.

## Install

```bash
pip install -r requirements.txt
```

## Collect licensed pretraining data

For a large starting corpus, use the controlled downloader for BigCode's **The Stack v2**. It filters for permissive files, skips vendor/generated files and obvious secrets, caps disk usage, and writes a provenance manifest. First accept the dataset terms on Hugging Face, obtain the required Software Heritage/Inria bulk-content agreement, configure AWS credentials, and authenticate with `huggingface-cli login`.

```bash
pip install datasets huggingface_hub boto3 'smart_open[s3]'
python download_stack.py --language Python --max-files 100000 --max-bytes $((20 * 1024**3))
```

The Stack v2 contains source code under many original licenses. Keep the manifest, preserve attribution requirements, honor removal requests, and do not redistribute the downloaded corpus as if it were your own. The Stack v2 metadata is streamable, but bulk source content is stored in Software Heritage S3 and requires the agreement and AWS credentials described by the dataset maintainers.

## Expand and version the tokenizer

The tokenizer remains byte-level BPE, but now includes explicit conversation tokens and supports tested vocabulary sizes of 32K, 48K, and 64K. The default expanded choice is 48K. First prepare a deduplicated, provenance-preserving vocabulary corpus:

```bash
python prepare_vocab_corpus.py --src corpus --out data/vocab_corpus.jsonl
python train_tokenizer.py --src data/vocab_corpus.jsonl --vocab-size 48000 --out code_tok_48k.json
python test_tokenizer.py --tokenizer code_tok_48k.json
```

This writes a tokenizer metadata sidecar and a skip report. The special tokens are `<|system|>`, `<|user|>`, `<|assistant|>`, `<|tool|>`, `<|end|>`, `<|eot|>`, and `<unk>`.

## Prepare data

Place licensed or public-domain source files under `corpus/`.

```bash
python train_tokenizer.py --src corpus --out code_tok.json
python prepare_data.py --src corpus --tokenizer code_tok.json --out data
```

The preparation step writes `data/train.bin`, `data/val.bin`, and metadata containing the actual vocabulary size.

Use [TOKENIZER_MIGRATION.md](TOKENIZER_MIGRATION.md) before replacing an existing tokenizer. A changed vocabulary cannot be paired with an old checkpoint; Slate now rejects such mismatches instead of loading them silently.

## Train

For limited hardware, use the checked-in small configuration. It uses 4 layers, 4 heads, 256 hidden dimensions, and a 256-token context window. It is for pipeline testing, not competitive quality:

```bash
python train.py --config configs/small.json --data data --out checkpoints-small --steps 20 --micro-batch 1 --grad-accum 1 --no-compile
```

Single GPU:

```bash
python train.py --micro-batch 1 --grad-accum 32
```

Multiple GPUs:

```bash
torchrun --standalone --nproc_per_node=8 train.py
```

Resume from a checkpoint:

```bash
torchrun --standalone --nproc_per_node=8 train.py --resume checkpoints/step_2000.pt
```

Use `--no-compile` if your PyTorch version or GPU does not support compilation.

Training now writes an atomic `latest.pt` recovery checkpoint every 50 steps by default, numbered checkpoints every 500 steps, preserves Python/NumPy/PyTorch/CUDA RNG states, and reports validation loss periodically. Resume with `--resume checkpoints/latest.pt`. Compiled and DDP-wrapped models are unwrapped before saving, so checkpoints load into ordinary inference models.

DDP replicates the full model on every GPU; it does not combine four 24 GB cards into one 96 GB memory pool. For the approximately 0.87B-parameter model, use a sharded strategy such as FSDP/ZeRO or GPUs with enough memory per replica. The current trainer's DDP mode is intended for replicated small-model experiments and must not be mistaken for model sharding.

## Generate

Validate loading before generating:

```bash
python validate_inference.py --checkpoint checkpoints-small/final.pt --tokenizer code_tok_48k.json
```

Then run actual inference:

```bash
python generate.py --checkpoint checkpoints-small/final.pt --tokenizer code_tok_48k.json "def is_palindrome(text):\n"
python generate.py --greedy --max-new 200 --checkpoint checkpoints-small/final.pt --tokenizer code_tok_48k.json "def add(a, b):\n"
```

Validation levels are distinct: Python compilation checks syntax only; `validate_inference.py` checks dependency availability, checkpoint architecture, state-dict loading, and tokenizer vocabulary compatibility; `generate.py` is the actual inference test and requires a trained checkpoint and tokenizer.

## Teach it to follow instructions

Raw code pretraining teaches continuation, not conversation. Create a JSONL file with examples such as:

```json
{"instruction":"Explain this Python function", "input":"def add(a, b): return a + b", "output":"This function returns the sum of a and b."}
```

Then normalize and fine-tune:

```bash
python prepare_instruct.py examples.jsonl
python finetune.py --checkpoint checkpoints/final.pt --steps 3000
python chat.py
```

The fine-tuner masks the user prompt in the loss, so the model is trained primarily to produce useful answers. Use many diverse, high-quality examples: debugging, explanations, tests, refactoring, safe refusals, and multi-turn conversations. Do not train on private or copyrighted data without permission.

## Web research and citations

Slate also includes a bounded research layer in [RESEARCH.md](RESEARCH.md). It uses a legitimate search provider, retrieves public pages with size and robots controls, caches search results separately from training data, deduplicates sources, and returns only citations that were actually retrieved. Configure `BRAVE_SEARCH_API_KEY` before using it:

```bash
python research.py --mode HIGH "What are the latest Python release changes?"
python research.py --mode ULTRACODE --json "Compare current Python packaging recommendations"
```

This layer does not magically teach the current checkpoint tool calling. Structured tool-use fine-tuning and evaluation are still required before the model should autonomously invoke search.

## Next upgrades

For better results, add deduplication, license filtering, document-level train/validation separation, packed examples, evaluation tests, instruction fine-tuning, and a code-execution/test gate. Never execute generated code without sandboxing it.
