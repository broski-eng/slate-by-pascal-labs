FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PORT=3000 \
    PYTHON_BIN=python3

RUN apt-get update \
    && apt-get install --no-install-recommends -y python3 ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod

COPY . .

EXPOSE 3000
CMD ["node", "server.js"]
