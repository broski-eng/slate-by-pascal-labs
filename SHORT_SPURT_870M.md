# Slate 870M short-spurt experiment

## Result

A near-870M Slate architecture completed a real CPU training run in short resumable spurts. The checkpoint was saved, reloaded, compatibility-validated, and used for actual generation.

## Important parameter-count distinction

The default 32K-vocabulary Slate configuration is 870,877,184 parameters. This experiment used the isolated milestone tokenizer with only 570 tokens, so the actual trained model contained 806,508,544 parameters. The transformer body was the large configuration; the smaller vocabulary reduced the tied embedding/output-head size.

This was therefore an **806.5M-parameter short-spurt run**, not a full 870.9M-parameter 32K-vocabulary pretraining run.

## Configuration

```json
{
  "block_size": 64,
  "n_layer": 16,
  "n_head": 16,
  "n_embd": 2048,
  "rope_base": 10000.0
}
```

Other settings:

- CPU-only PyTorch 2.16.0+cu132
- Micro-batch: 1
- Gradient accumulation: 1
- Mixed precision disabled because CUDA was unavailable
- No compilation
- 10 total optimization steps
- Training data: the isolated 570-token milestone corpus

## Resume test

The run was split into two spurts:

```text
Spurt 1: steps 0–5, saved step_5.pt
Spurt 2: resumed from step_5.pt, completed steps 6–9, saved final.pt
```

The final checkpoint loaded successfully with strict state-dictionary validation:

```json
{
  "status": "loading-pass",
  "device": "cpu",
  "vocab_size": 570,
  "block_size": 64,
  "parameters": 806508544
}
```

## Actual generation

Code prompt:

```text
def is_palindrome(text):
```

Output:

```text
def is_palindrome(text):
ver�usts�� 2ǣ(usts
```

English prompt:

```text
Slate is
```

Output:

```text
Slate iswardsin������aaaa
```

The model generated from its own resumed weights, but the outputs are clearly unusable. The replacement characters and repetition are consistent with an extremely small vocabulary/training corpus and only 10 optimizer steps.

## Conclusion

Short spurts work technically: Slate can checkpoint, resume, reload, and generate with the large architecture on CPU. They do not solve the fundamental compute and data requirements. Meaningful 870M training still requires a compatible 32K/48K tokenizer, a large legally usable corpus, distributed GPU training, mixed precision, and many more optimization steps.

The temporary corpus and checkpoints were not added to GitHub.
