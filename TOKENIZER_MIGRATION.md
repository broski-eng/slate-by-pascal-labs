# Slate tokenizer migration

## Compatibility rule

A tokenizer and checkpoint are a matched pair. The model's embedding and output-head dimensions must equal the tokenizer vocabulary size. An expanded tokenizer cannot be used with an old checkpoint automatically.

The original tokenizer and checkpoints are preserved. Train expanded tokenizers to separate files, for example:

```bash
python train_tokenizer.py --src data/vocab_corpus.jsonl --vocab-size 48000 --out code_tok_48k.json
python test_tokenizer.py --tokenizer code_tok_48k.json
```

Then create a fresh model using the tokenizer's recorded vocabulary size. Existing weights may only be reused with an explicit embedding migration, which requires a deliberate mapping and retraining of new rows; this repository does not perform that lossy operation silently.

## Version metadata

Every tokenizer writes a sidecar file containing its vocabulary size, special-token list, requested size, and SHA-256 hash. Keep that file with the tokenizer and checkpoint.

## Tokenizer knowledge is not model knowledge

A word being represented by one token only improves token efficiency. It does not mean Slate has learned the word, its meaning, or how to use it. Language knowledge comes from pretraining and instruction data; evaluate it separately.
