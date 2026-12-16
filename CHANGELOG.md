# Changelog

## 0.2.0

Rebuilt on the current Galya API (`/v1/item`, `/v1/user`, `/v1/recommend`, `/v1/rerank`, `/v1/search`). Breaking: the 0.1 functions (`indexDocument`, `runLink`, `runAsk`, `runExplain`, batch jobs) are gone.

- `Galya` client class: `upsertItems`, `deleteItem`, `record`, `deleteUser` from mutations; `rerank`, `recommend`, `search`, `taste`, `user` from actions.
- Durable delivery: writes are queued in the caller's transaction and sent in batches (100 items, 500 interactions per shopper) with idempotency ids, backoff on network errors, 429 and 5xx, and no retry on other 4xx. `status`, `retryFailed` and `flush` for operations.
- Ranking never throws: `source: "fallback"` returns the caller's order on any error or timeout (default 3 s).
- Items and shoppers use the host's own ids; the id mapping table is gone.
- No runtime dependencies (drops `@galya/agents`).
- `npm install github:GalyaIntelligence/galya-convex` builds on install.
- `docs/agent-setup.md`: a prompt for coding agents to integrate the component.

## 0.1.0

- Initial Convex component over the earlier entity API.
