# Pascal Labs API and Developer Console Requirements

## Product

Pascal Labs provides one coherent developer surface around the Slate model line: a secure API, a developer console, documentation, model status, and a future research/RAG layer. The first milestone is an OpenAI-compatible chat API and console, not a billing system or a replacement model.

## Required working behavior

- Register, log in, log out, and maintain authenticated developer sessions.
- Store password hashes, never plaintext passwords.
- Create multiple `pascal_sk_...` API keys, show each full key only at creation, revoke keys immediately, and store only hashes plus short prefixes.
- Authenticate API requests with Bearer keys and enforce ownership boundaries.
- Expose `POST /v1/chat/completions`, `GET /v1/models`, `GET /v1/models/{model_id}`, and `GET /v1/usage`.
- Support JSON chat requests, system/user/assistant messages, temperature, max tokens, model selection, request IDs, errors, and buffered SSE when the current provider cannot stream token-by-token.
- Connect to actual Slate native checkpoint inference when `SLATE_CHECKPOINT` and `SLATE_TOKENIZER` are configured.
- Return a truthful provider-unavailable error when the checkpoint or required dependencies are missing.
- Keep any development/demo provider explicitly labelled and never present it as Slate output.
- Track request status, model, timestamps, input/output/total tokens, latency, API key, and account.
- Provide configurable request-per-minute, request-per-day, and token-per-day limits for keys and accounts.
- Provide a responsive dark developer console for overview, API keys, playground, documentation, and account/security information.
- Do not implement payments or billing in this milestone.

## Security

- Use cryptographically secure random API-key and session-token generation.
- Hash API keys and sessions before storage; compare token digests safely.
- Do not log credentials, bearer values, passwords, or full keys.
- Use secure, HTTP-only, cross-site-compatible Preview cookies; allow plain HTTP local development only through an explicit environment setting.
- Restrict account data and API-key operations by authenticated account ownership.
- Do not expose administrative functionality to ordinary API keys.
- Fail closed for backend/model/database failures.

## Non-goals for this milestone

- Paid billing, invoices, or payment collection.
- Fabricated embeddings; `/v1/embeddings` is not exposed until Slate has a real embedding implementation.
- Tool calling, autonomous research, and RAG execution; the UI documents these as future work unless a real provider is later added.
- Replacing Slate’s model architecture or training pipeline.
