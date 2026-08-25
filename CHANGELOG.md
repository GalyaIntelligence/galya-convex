# Changelog

## 0.1.0

- Initial Convex component: catalog sync, batch backfill, link, search, rerank, ask, and explain over `api.galya.io/v1`.
- Host helpers inject `GALYA_API_KEY` (`runLink`, `runEnsureUser`, `runBackfillPage`, plus search/rerank/ask/explain and schedule index/delete). Call these instead of `components.galya.*` directly.
