# Experimental Slate runtime artifact

This directory contains a real small Slate checkpoint trained locally from the Slate and Pascal Labs source/documentation corpus.

- Architecture: 4 layers, 4 heads, 256 hidden size, 256 context
- Parameters: 4,977,664
- Checkpoint: `final.pt`, training step 119
- Tokenizer: `code_tok.json`, 7,155 vocabulary entries
- Training: 120 CPU steps with validation at step 60

This is an experimental native Slate model, not the planned 870M production checkpoint. The Pascal Labs API labels responses as `slate_native` when this artifact is loaded.
