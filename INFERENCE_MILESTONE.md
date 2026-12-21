# Slate first genuine inference milestone

## Result

Slate successfully trained and reloaded a small checkpoint, then generated text on CPU from its own trained weights. This is an end-to-end smoke test, not evidence of intelligence or production readiness.

## Environment

- Python 3.12.3
- PyTorch 2.16.0+cu132
- tokenizers 0.21.4
- NumPy 2.5.5
- CUDA unavailable; CPU execution
- Approximately 7.8 GiB system memory
- 6 PyTorch CPU threads

## Artifacts

All artifacts were created in an isolated `/tmp/slate-milestone` directory and did not overwrite repository files:

- 24 synthetic mixed code/English documents
- 570-token tokenizer with the required special tokens
- 23 training documents and 1 validation document
- 26,818 training tokens and 1,166 validation tokens
- Small model: 4 layers, 4 heads, 256 hidden dimensions, 256-token context
- 3,291,904 parameters
- 40 CPU training steps
- Final checkpoint size: approximately 39.5 MB

## Validation

Tokenizer tests passed. Data metadata reported `vocab_size: 570`. `validate_inference.py` passed strict checkpoint loading:

```json
{
  "status": "loading-pass",
  "device": "cpu",
  "vocab_size": 570,
  "block_size": 256,
  "parameters": 3291904
}
```

`generate.py` was run three times, loading the checkpoint from disk each time:

### Python prompt

Prompt: `def is_palindrome(text):`

Output was the prompt followed by blank/repeated whitespace lines. The model generated tokens, but did not produce a useful completion.

### English prompt

Prompt: `Slate is`

Output began:

```text
Slate isuraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluraluralural
```

### Reload test

Prompt: `Python functions`

Output began:

```text
Python functionscharactercharactercharactercharactercharactercharactercharactercharactercharactercharactercharactercharacter
```

The repeated outputs are a failure of model quality, not a loading failure. They are expected from the tiny corpus and extremely short training run.

## Issues discovered and fixed

1. The original environment lacked PyTorch and `tokenizers`.
2. The newest available `tokenizers 1.0.0` did not expose the `trainers` API used by Slate. The workflow now pins `tokenizers>=0.20,<0.22`.
3. `train_tokenizer.py` was found empty during the milestone and was restored.
4. `prepare_data.py` required legacy `<eot>` while the expanded tokenizer uses `<|eot|>`; it now accepts both.
5. `train.py` used its CLI block-size default instead of the loaded small configuration; it now uses `cfg.block_size`.

## Limitations

This experiment does not demonstrate useful coding ability, general understanding, web research, instruction following, factual accuracy, or production safety. The corpus was synthetic and tiny, the vocabulary was only 570 tokens, training was only 40 steps, and the model was trained from scratch on CPU. A meaningful Slate model requires a large legally usable corpus, much longer training, held-out evaluations, instruction fine-tuning, and safety testing.
