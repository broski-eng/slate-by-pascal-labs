# Pascal Labs API

The first API surface is OpenAI-compatible where Slate can support it. The service never returns a successful Slate response unless a real checkpoint provider completes inference.

## Configuration

Required for the managed database:

```bash
DATABASE_URL=mysql://...
```

Native Slate inference requires:

```bash
SLATE_PROVIDER=native
SLATE_ROOT=/home/ubuntu/mycoder
SLATE_CHECKPOINT=/path/to/final.pt
SLATE_TOKENIZER=/path/to/code_tok.json
```

For a clearly labelled local UI test only:

```bash
SLATE_PROVIDER=demo
```

Demo mode is not Slate inference and is exposed as `development_demo` in model status and responses. It should not be used for production.

Optional settings include `SLATE_MODEL_ID` (default `slate`), `SLATE_TIMEOUT_MS` (default 120000), `MAX_OUTPUT_TOKENS` (default 2048), `COOKIE_SECURE` (set `false` only for plain HTTP local development), `APP_ORIGIN`, and database pool limits.

## Accounts and keys

Register and sign in through the console. API keys use the form `pascal_sk_<secure random secret>`. The plaintext secret is returned once from `POST /api/keys`; only a SHA-256 digest and short prefix are stored. Revoke keys through `POST /api/keys/:id/revoke`.

## Browser playground

The public [API playground](https://pascalapi-mevviqiq.manus.space/playground.html) sends requests directly from your browser to the Pascal Labs API. Paste a `pascal_sk_...` key into the password field, enter a prompt, and choose the generation settings. The page keeps the key in JavaScript memory only for the active request: it does not save the key in local storage, session storage, cookies, URLs, analytics, or the Pascal Labs server. Clear the field after use and never paste a production key into an untrusted page.

## Website assistant

The signed-in console includes a separate Pascal Labs assistant panel backed by the managed Manus AI model `gpt-6.3-astra`. The browser sends the conversation to the session-authenticated route below; the built-in runtime credential remains server-side and is never exposed to browser JavaScript.

```http
POST /api/assistant/chat
Content-Type: application/json

{"messages":[{"role":"user","content":"How do I create an API key?"}]}
```

The response includes `assistant`, `model`, `source: "manus_builtin"`, and request IDs. The assistant is not native Slate inference and does not change Slate API usage events. If the Manus runtime is unavailable, the route returns a structured error rather than a fabricated response.

## Chat

```bash
curl https://pascalapi-mevviqiq.manus.space/v1/chat/completions \
  -H "Authorization: Bearer pascal_sk_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"slate","messages":[{"role":"user","content":"Hello Slate"}],"temperature":0.7,"max_tokens":128}'
```

### JavaScript

The API is compatible with a small `fetch` wrapper, so no Pascal Labs-specific package is required for the first milestone:

```js
const response = await fetch('https://pascalapi-mevviqiq.manus.space/v1/chat/completions', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${process.env.PASCAL_API_KEY}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    model: 'slate',
    messages: [{role: 'user', content: 'Explain API request IDs.'}],
    max_tokens: 128,
  }),
});

if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`);
const completion = await response.json();
console.log(completion.choices[0].message.content);
```

### Python

The endpoint can be called with the standard library, or with any OpenAI-compatible client configured with the Pascal Labs base URL. This standard-library example makes the actual request contract explicit:

```python
import json
import os
import urllib.request

payload = {
    "model": "slate",
    "messages": [{"role": "user", "content": "Explain API request IDs."}],
    "max_tokens": 128,
}
request = urllib.request.Request(
    "https://pascalapi-mevviqiq.manus.space/v1/chat/completions",
    data=json.dumps(payload).encode(),
    headers={
        "Authorization": f"Bearer {os.environ['PASCAL_API_KEY']}",
        "Content-Type": "application/json",
    },
    method="POST",
)
with urllib.request.urlopen(request, timeout=60) as response:
    completion = json.load(response)
print(completion["choices"][0]["message"]["content"])
```

Supported message roles are `system`, `user`, and `assistant`. The current model provider supports `temperature`, `max_tokens`, and `stream`. `top_p`, tools, function calls, embeddings, and multimodal inputs are not exposed as active features.

## Streaming

Set `"stream": true` to receive Server-Sent Events. The current CLI-backed provider emits one buffered completion in an SSE envelope and returns `X-Pascal-Stream-Mode: buffered`. Token-by-token streaming requires a future persistent provider and is not claimed here.

## Models

`GET /v1/models` and `GET /v1/models/:model_id` require an API key. The model record reports `ready`, `development_demo`, or `unavailable` and includes an explicit source and availability reason.

## Usage and limits

`GET /v1/usage` reports usage for the authenticated API key. The console’s `/api/usage` reports account-wide usage. Successful and failed requests are recorded separately when the database is available. Rate-limit responses use HTTP 429 and include `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`, and where applicable `Retry-After`.

## Errors

Errors use this shape:

```json
{"error":{"message":"...","type":"invalid_request_error","code":"..."}}
```

Every response includes an `X-Request-ID` header. Provider failures use codes such as `slate_unavailable`, `slate_timeout`, and `slate_inference_failed`; the API does not convert them into a fabricated assistant message.

## Current blockers

The managed project is an API/console shell until a valid Slate checkpoint and tokenizer are configured. The existing Slate CLI provider loads the model per request and is therefore a correctness-first development adapter, not a production throughput design. A persistent worker or vLLM-compatible adapter should be added before public serving.
