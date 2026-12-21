FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PORT=3000 \
    PYTHON_BIN=python3 \
    SLATE_PROVIDER=native \
    SLATE_ROOT=/app/slate_runtime \
    SLATE_CHECKPOINT=/app/slate_runtime/final.pt \
    SLATE_TOKENIZER=/app/slate_runtime/code_tok.json

RUN apt-get update \
    && apt-get install --no-install-recommends -y python3 python3-pip ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod

# CPU-only dependencies for the packaged experimental Slate checkpoint.
# Install ordinary dependencies from PyPI first; the PyTorch CPU index does not mirror them.
RUN python3 -m pip install --no-cache-dir --break-system-packages \
      --index-url https://pypi.org/simple \
      filelock typing-extensions sympy networkx jinja2 fsspec setuptools tokenizers==0.21.4 \
    && python3 -m pip install --no-cache-dir --break-system-packages --no-deps \
      --index-url https://download.pytorch.org/whl/cpu \
      torch==2.6.0

COPY . .

# Reassemble the large checkpoint from Git-safe chunks; the complete artifact is not stored in Git.
RUN cat slate_runtime/final.pt.part-* > slate_runtime/final.pt \
    && rm slate_runtime/final.pt.part-*

EXPOSE 3000
CMD ["node", "server.js"]
