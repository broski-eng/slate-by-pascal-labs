# Pascal Labs Architecture and Design

## Architecture

The project is a small Node.js/Express service with a static browser console and a MySQL-compatible managed database. The API owns authentication, sessions, API keys, rate limits, usage events, model metadata, and provider errors. The Slate provider is an adapter boundary: the first adapter calls a separate Python worker that imports the existing Slate model/checkpoint code; a future adapter can call vLLM or another optimized backend without changing API contracts. The provider never invents a successful Slate response.

```text
Browser console ── cookie session ──┐
                                    ├── Express API ── MySQL
SDK/curl ── Bearer pascal_sk_... ───┘        │
                                             ├── auth/key/rate/usage
                                             ├── model registry/status
                                             └── SlateProvider
                                                    │
                                      Python bridge ── Slate checkpoint/tokenizer
```

Database tables are `accounts`, `sessions`, `api_keys`, and `usage_events`. Passwords, API keys, and session tokens are never stored in plaintext. Migrations are explicit and are not silently run against the shared managed database during tests.

## Design exploration

1. **Operator’s Slate** (0.04): dense black console with neon diagnostics and terminal-first interaction.
2. **Blue-hour systems** (0.07): dark navy/charcoal surfaces, restrained cyan signals, technical typography, and quiet data-rich panels.
3. **Paper-and-ink laboratory** (0.03): warm documentation surfaces with editorial tables and sparse controls.

Chosen direction: **Blue-hour systems**.

### Design Movement

Blue-hour systems combines Swiss information design with observability-console discipline: calm, deliberate, and legible under sustained developer use.

### Core Principles

- State before decoration: API health, provider readiness, and usage are immediately visible.
- Technical density with breathing room: compact metadata, generous panel padding, no noisy gradients.
- Cyan is a signal, not a default accent: use it for actions and verified status, not every label.
- Every unavailable capability is named plainly instead of being hidden behind a fake demo.

### Color Philosophy

Deep navy and charcoal make long code and log sessions comfortable. Slate-blue surfaces separate work areas without creating card clutter. Restrained cyan marks a real action or healthy connection; amber and red are reserved for limits, warnings, and failures.

### Layout Paradigm

A persistent left rail anchors the product line while the main pane behaves like an instrument console: one strong page heading, a status strip, then asymmetric content panels. The playground gets the widest workspace; account and documentation remain one click away.

### Signature Elements

- A thin cyan status rail on active navigation items.
- Monospace metadata labels paired with quiet sans-serif content.
- Small “source” badges distinguishing native Slate, development demo, and unavailable states.

### Interaction Philosophy and Animation

Interactions should feel immediate and explicit. Use short opacity and border transitions only for hover/focus; no looping motion or decorative loading. Streaming output uses a simple caret and status label, while failed inference stays visible in the activity feed.

### Typography System

Use the system sans stack for body copy and headings, with `ui-monospace` for API paths, model IDs, timestamps, and token counts. Headings use tight tracking and strong contrast; labels use uppercase microtype sparingly.

### Brand Essence

Pascal Labs is a transparent, developer-first AI lab building a model line people can inspect, integrate, and improve. Personality: **measured, capable, candid**.

### Brand Voice

Headlines are precise: “Build on Slate.” CTAs are direct: “Create an API key.” Status copy says what happened: “Checkpoint unavailable — configure `SLATE_CHECKPOINT` to enable native inference.”

### Wordmark and Logo

The wordmark uses `PASCAL / LABS` as a stacked technical lockup with a small cyan square offset like a compiler cursor. The product mark is a simple slate-blue parallelogram containing a single cyan diagonal cut; it is intentionally original and not a copy of another company’s mark.

### Signature Brand Color

Pascal Cyan: `#62E6D4`, used only for active controls, healthy provider state, and primary focus rings.
