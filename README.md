# `@galya/convex`

A [Convex](https://convex.dev) component for [Galya](https://www.galya.io). It keeps Galya in step with your catalog and your shoppers' behavior, then reranks, recommends and searches by each shopper's taste.

Galya is B2B taste infrastructure for ecommerce. Our proprietary model, GRWM-JEPA-1, predicts what each customer will buy next from their first session, powering end-to-end enterprise solutions that make retail and D2C brands more profitable.

- **Durable writes.** Call `upsertItems` and `record` from your mutations. They are queued in the same transaction as your own write and delivered in batches in the background, with idempotency ids and retries. A Galya outage never fails a checkout.
- **Safe reads.** `rerank`, `recommend` and `search` never throw. On any error or timeout they return `source: "fallback"` and your own order.
- **Your ids.** Items and shoppers use the ids you already have. Nothing to map.

Works on a Convex cloud deployment or a local one (`npx convex dev`, "develop locally", no Convex account needed). The component only makes outgoing calls to `https://api.galya.io`, so nothing has to be reachable from the internet.

## Using a coding agent

From the root of your Convex project, send your agent (Claude Code, Cursor, Codex, ...) this prompt:

```text
Integrate Galya into this Convex app using the @galya/convex component.
Install it with: npm install github:GalyaIntelligence/galya-convex
Then read node_modules/@galya/convex/docs/agent-setup.md and follow it step by step,
including every check. Use https://galya.io/docs as the API reference.
Ask me for the Galya key when you need it and have me store it with
npx convex env set GALYA_API_KEY; never write it to a file.
Finish with the report described in agent-setup.md.
```

The full guide the agent follows is [`docs/agent-setup.md`](./docs/agent-setup.md).

## Install

```bash
npm install github:GalyaIntelligence/galya-convex
```

```ts
// convex/convex.config.ts
import { defineApp } from "convex/server";
import { v } from "convex/values";
import galya from "@galya/convex/convex.config.js";

const app = defineApp({
  env: {
    GALYA_API_KEY: v.optional(v.string()),
    GALYA_API_BASE_URL: v.optional(v.string()),
  },
});
app.use(galya, { env: { GALYA_API_KEY: app.env.GALYA_API_KEY, GALYA_API_BASE_URL: app.env.GALYA_API_BASE_URL } });
export default app;
```

```bash
npx convex env set GALYA_API_KEY galya_sk_...
```

| Variable | Required | Notes |
| --- | --- | --- |
| `GALYA_API_KEY` | yes | Workspace secret `galya_sk_...`. Server side only. |
| `GALYA_WORKSPACE_ID` | with an account key | Pass it to the component the same way if you use a `galya_ak_...` key. |
| `GALYA_API_BASE_URL` | no | Defaults to `https://api.galya.io`. |

## Use

```ts
// convex/galya.ts
import { Galya } from "@galya/convex";
import { components } from "./_generated/api";

export const galya = new Galya(components.galya, { schema: "fashion" });
```

### Catalog

```ts
// in the mutation that creates or updates a product
await galya.upsertItems(ctx, {
  id: product.sku,
  title: product.name,
  text: product.description,
  image_url: product.images[0],
  metadata: { category: product.category, price: product.price },
});

// when a product is removed for good
await galya.deleteItem(ctx, product.sku);
```

Send every product once, then send products again whenever they change. Galya reads new and changed items in the background (`pending`, then `ready`) and skips anything unchanged, so calling `upsertItems` on every product write is fine. Repeated upserts of one item before it is sent are merged into one call.

### Shopper behavior

```ts
// wherever your app records a view, like, add to bag or purchase
await galya.record(ctx, shopperId, {
  id: eventId,            // stable id: makes retries and re-runs safe
  item_id: sku,
  tag: "added to bag",    // plain language: "viewed", "liked", "added to bag", "bought", "unliked"
  at: new Date(event.at).toISOString(),
});
```

Shoppers are created on their first event. Use an anonymous id; never send names or emails. To move an anonymous shopper's history to a signed-in account, call `galya.user(ctx, { user_id: accountId, merge_from: [anonId] })`. To erase a shopper, `galya.deleteUser(ctx, shopperId)`.

### Ranking

```ts
// in an action
const r = await galya.rerank(ctx, { userId: shopperId, itemIds: products.map((p) => p.sku) });
// r.ids: every candidate, in Galya's order (or yours on fallback)
// r.source: "galya" | "fallback"; r.stateSource: where the taste came from

const home = await galya.recommend(ctx, { userId: shopperId, limit: 24 });
const results = await galya.search(ctx, { query: "black boots for work", userId: shopperId });
const { taste } = await galya.taste(ctx, shopperId); // per-field leanings and a one-line summary
```

`stateSource` is `cold_start` or `pooled` when Galya has no history for the shopper yet. Treat those as not personalized if you label personalized lists in your UI.

`rerank` and `recommend` accept `where` (for example `metadata.in_stock = true`) and `recommend` accepts `excludeInteracted`. See the [`where` grammar](https://galya.io/docs/guides/items#filter-the-catalog).

### Delivery status

```ts
export const galyaStatus = query({ args: {}, handler: (ctx) => galya.status(ctx) });
```

Returns queued, sent and failed counts, per-outcome counters (`interactions:recorded`, `interactions:item_pending`, `items:sent`, ...) and recent failures. Errors that will not succeed on retry (such as `401 invalid_api_key`) fail immediately; network errors, timeouts, 429 and 5xx are retried with backoff. `galya.retryFailed(ctx)` requeues failed rows after you fix the cause.

### Existing history

Page through your stored events in a mutation and pass them to `record` with their original ids and times. Re-running is safe: Galya ignores ids it already has.

```ts
export const backfill = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query("events").paginate({ cursor: cursor ?? null, numItems: 500 });
    for (const e of page.page) {
      await galya.record(ctx, e.shopperId, { id: e._id, item_id: e.sku, tag: TAGS[e.type], at: new Date(e.at).toISOString() });
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.galya.backfill, { cursor: page.continueCursor });
  },
});
```

## API

| Method | Context | Galya endpoint |
| --- | --- | --- |
| `upsertItems(ctx, items)` | mutation, action | `POST /v1/item` (batched by 100) |
| `deleteItem(ctx, id)` | mutation, action | `DELETE /v1/item/{id}` |
| `record(ctx, userId, interactions)` | mutation, action | `POST /v1/user` interactions (batched by 500 per shopper) |
| `deleteUser(ctx, userId)` | mutation, action | `DELETE /v1/user/{id}` |
| `rerank(ctx, { userId, itemIds, where? })` | action | `POST /v1/rerank`, or `POST /v1/user` with `where` |
| `recommend(ctx, { userId, limit?, where?, excludeInteracted? })` | action | `POST /v1/recommend`, or `POST /v1/user` with filters |
| `search(ctx, { query, userId?, where?, limit? })` | action | `POST /v1/search` |
| `taste(ctx, userId)` | action | `POST /v1/user` with `include: ["taste"]` |
| `user(ctx, body)` | action | raw `POST /v1/user` |
| `getItem`, `listItems` | action | `GET /v1/item` |
| `status(ctx)`, `retryFailed(ctx)`, `flush(ctx)` | query / mutation | local queue |

Full API reference: https://galya.io/docs

## Testing

```bash
npm test
```

To use the component in your own `convex-test` tests, register it with `@galya/convex/test`.

## License

MIT
