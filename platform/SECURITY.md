# Security review and deployment checklist

## Implemented controls

- API keys and session tokens use `crypto.randomBytes` and are stored only as SHA-256 digests.
- API key plaintext is returned only on creation; the console never fetches it later.
- Passwords are hashed with bcryptjs cost 12.
- Session cookies are HTTP-only and use `SameSite=None; Secure` by default for embedded HTTPS Preview; `COOKIE_SECURE=false` is an explicit local-only override.
- Bearer keys cannot reach account-management routes; session authentication is required there.
- Key queries are scoped by authenticated account ID.
- Revoked keys fail authentication immediately.
- Request IDs are generated server-side.
- Logs use a whitelist-style filter and omit names matching key, token, password, secret, authorization, or cookie.
- Model/provider failure returns an error rather than a fabricated Slate answer.
- Embeddings, tools, billing, and autonomous research are not exposed without real implementations.
- Security headers are enabled with Helmet; framing is not blocked so the managed Preview iframe remains usable.

## Before production

- Set `COOKIE_SECURE=true`, a fixed `APP_ORIGIN`, and a production `DATABASE_URL` through protected secret configuration.
- Configure `SLATE_CHECKPOINT` and `SLATE_TOKENIZER` only through server-side secrets or mounted private storage.
- Run `pnpm migrate` against the intended database after reviewing the additive migration.
- Add a persistent provider worker or vLLM adapter; do not run one Python process/model load per public request.
- Put TLS, request-body limits, reverse-proxy timeouts, and network policy in front of the service.
- Add account email verification, password reset, session listing/revocation, CSRF protection for cookie-authenticated state changes, and abuse monitoring before broad public registration.
- Add persistent rate-limit counters or Redis if the service runs multiple instances; the current RPM bucket is process-local while daily limits use database usage events.
- Review dependency licenses and pin the lockfile.
- Run isolated database and full-stack tests; never use the shared managed database for destructive test data.
- Keep generated-code execution disabled unless a separate sandbox is implemented.
- Do not publish until native inference, migrations, backup/export procedures, and monitoring are verified.
