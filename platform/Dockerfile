FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PORT=3000 \
    PYTHON_BIN=python3 \
    SLATE_PROVIDER=native \
    SLATE_ROOT=/app/slate_runtime \
    SLATE_CHECKPOINT=/app/slate_runtime/weights.npz \
    SLATE_CONFIG=/app/slate_runtime/config.json \
    SLATE_TOKENIZER=/app/slate_runtime/code_tok.json

RUN apt-get update \
    && apt-get install --no-install-recommends -y python3 python3-pip ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod

# Lightweight dependencies for the packaged NumPy Slate runtime.
RUN python3 -m pip install --no-cache-dir --break-system-packages \
      --index-url https://pypi.org/simple \
      'numpy>=2.0,<3' tokenizers==0.21.4

COPY . .

EXPOSE 3000
CMD ["node", "server.js"]
