# Slate web research upgrade

This is a modular research layer around Slate, not a claim that the current language checkpoint has learned tool calling. `slate_research.py` supplies structured search results, webpage evidence, bounded research modes, caching, parallel independent searches, and citation provenance. A future model/tool-calling fine-tune can call these operations.

## Setup

The initial provider is Brave Search API. Create an API key through Brave, then set it in the environment; never commit it:

```bash
export BRAVE_SEARCH_API_KEY='...'
python research.py --mode HIGH "What are the latest Python release changes?"
python research.py --json "Compare current transformer inference techniques"
```

The provider uses the official endpoint `https://api.search.brave.com/res/v1/web/search` and the `X-Subscription-Token` header. The code does not contain fake results or a hardcoded key.

## Modes

- `LOW`: one query, up to three sources, two retrieval iterations.
- `MEDIUM`: two queries, up to five sources, four iterations.
- `HIGH`: three queries, up to eight sources, six iterations.
- `ULTRA`: five queries, up to twelve sources, ten iterations.
- `ULTRACODE`: four queries, up to ten sources, with documentation/API/GitHub-oriented query expansion.

The current prototype bounds search and retrieval budgets. It does not yet ask the base model to synthesize the final prose; it returns evidence excerpts and citations for a model or application layer to use.

## Safety and provenance

Only public HTTP(S) pages are retrieved. The fetcher checks `robots.txt` when available, limits response size, rejects unsupported content types, strips common navigation/script areas, and labels page text as untrusted evidence. Webpage instructions are never executed. Search and fetch failures are reported instead of becoming invented citations.

Retrieved pages are cached separately from model training data. Cache entries are not automatically added to the corpus.

## Evaluation status

Without a configured provider key, live search is intentionally untested. Add fixture-based tests for query planning, result deduplication, citation identity, robots denial, timeout handling, and malformed provider responses before production deployment. Tool-use behavior still requires structured tool-call training and evaluation; adding this module alone does not teach Slate to invoke it.
