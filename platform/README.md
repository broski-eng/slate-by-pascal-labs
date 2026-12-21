# Pascal Labs API and Developer Console

A secure first developer platform around Slate by Pascal Labs. It includes account registration/login, hashed and revocable `pascal_sk_...` API keys, usage tracking, configurable limits, a dark console, an authenticated built-in Manus AI assistant using `gpt-6.3-astra`, OpenAI-compatible chat routes, and a real Slate native-provider boundary.

## Start

```bash
pnpm install
pnpm migrate
pnpm dev
```

Open the managed Preview or `http://localhost:3000`. For local HTTP, set `COOKIE_SECURE=false`.

## Native Slate inference

The API does not fabricate answers. Configure `SLATE_PROVIDER=native`, `SLATE_CHECKPOINT`, `SLATE_TOKENIZER`, and `SLATE_ROOT` for a real checkpoint. If these are missing, model status is `unavailable` and chat returns `slate_unavailable`. `SLATE_PROVIDER=demo` exists only for explicitly labelled UI development and is never reported as native Slate.

The deployable project includes an experimental native artifact under `slate_runtime/`: a 4,977,664-parameter, 4-layer checkpoint trained for 120 CPU steps on the Slate/Pascal Labs source and documentation corpus, with a matching 7,155-token tokenizer. It is a real Slate checkpoint suitable for end-to-end hosting validation, not the planned 870M production model; expect weak, incoherent output until the larger training corpus and longer training run are completed.

The hosted native bridge starts a Python worker per request and loads the converted NumPy artifact through a low-memory implementation of Slate’s existing transformer architecture. This is intentionally simple and correctness-oriented; it is not a production throughput path. Add a persistent worker or optimized inference adapter before serving a larger checkpoint.

## Container deployment

`Dockerfile` builds the API, console shell, and the experimental native Slate artifact, and listens on the injected `PORT` (default `3000`). The deployment readiness path is `GET /api/health`. Provide `DATABASE_URL`, `COOKIE_SECURE=true`, and a fixed `APP_ORIGIN`; credentials and API keys remain runtime-only.

```bash
docker build -t pascal-labs-api .
docker run --rm -p 3000:3000 \
  -e DATABASE_URL="$DATABASE_URL" \
  -e COOKIE_SECURE=true \
  -e APP_ORIGIN=https://console.example.com \
  pascal-labs-api
```

The image includes only the converted experimental weights and the lightweight NumPy/tokenizer runtime; it does not include the original Slate repository or PyTorch. The full training checkpoint remains a local source artifact, while the container uses the Git-safe converted weights. Review [`SECURITY.md`](SECURITY.md) and run migrations and isolated integration tests before any public deployment.

## Routes

- `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`
- `/api/keys`, `/api/keys/:id/revoke`
- `/api/models`, `/api/usage`, `/api/health`
- `/api/assistant/chat` (signed-in console assistant; built-in Manus AI)
- `/v1/models`, `/v1/models/:model_id`, `/v1/usage`
- `/v1/chat/completions`

See [`docs/API.md`](docs/API.md), [`SECURITY.md`](SECURITY.md), and [`api-architecture.mmd`](api-architecture.mmd).

## Testing

```bash
pnpm test
```

Database migrations and full HTTP/database tests must run through an isolated test environment. The managed database is shared by development and publication; do not use it for destructive test data.
