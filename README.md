# `@galya/convex`

Convex component for [Galya](https://www.galya.io) taste APIs.

Convex keeps your catalog and users. 

This component syncs those documents into `https://api.galya.io/v1` 

(via `[@galya/agents](https://www.npmjs.com/package/@galya/agents)`) and exposes **search, rerank, ask, explain, and link**.

## Install

```bash
npm install @galya/convex @galya/agents convex
```

```ts
// convex/convex.config.ts
import { defineApp } from "convex/server";
import { v } from "convex/values";
import galya from "@galya/convex/convex.config.js";

const app = defineApp({
  env: {
    GALYA_API_KEY: v.string(),
    GALYA_WORKSPACE_ID: v.optional(v.string()),
    GALYA_API_BASE_URL: v.optional(v.string()),
  },
});
app.use(galya, {
  env: {
    GALYA_API_KEY: app.env.GALYA_API_KEY,
    GALYA_WORKSPACE_ID: app.env.GALYA_WORKSPACE_ID,
    GALYA_API_BASE_URL: app.env.GALYA_API_BASE_URL,
  },
});
export default app;
```

Set these on the **host** Convex deployment (Dashboard → Settings → Environment Variables). Binding them in `app.use` is what makes the component see them (component functions cannot read host env on their own). Host helpers also copy `process.env` onto each call as a fallback.


| Variable             | Required         | Notes                                                           |
| -------------------- | ---------------- | --------------------------------------------------------------- |
| `GALYA_API_KEY`      | yes              | Workspace secret `galya_wsk_…` (or account secret `galya_sk_…`) |
| `GALYA_WORKSPACE_ID` | for `galya_sk_…` | Workspace public id                                             |
| `GALYA_API_BASE_URL` | no               | Defaults to `https://api.galya.io/v1`                           |


Publishable keys (`galya_wpub_…`, `galya_pub_…`) are rejected. Use `@galya/sdk` in the browser for dwell/scroll ingest.

Component functions cannot see host env vars. Pass the key through the [host helper](#schedule-sync-from-a-mutation) (it reads `process.env` in the host mutation/action) or pass `credentials` on each call.

## Schedule sync from a mutation

Convex mutations cannot call HTTP. After you write a row, schedule an action:

```ts
// convex/products.ts
import { v } from "convex/values";
import { mutation } from "./_generated/server";
import { components } from "./_generated/api";
import { scheduleIndexDocument, scheduleDeleteDocument } from "@galya/convex";

export const upsertProduct = mutation({
  args: { /* title, url, description, isPublished */ },
  handler: async (ctx, args) => {
    const id = await ctx.db.insert("products", args);
    await scheduleIndexDocument(ctx, components.galya, {
      tableName: "products",
      documentId: id,
      url: args.url,
      content: [args.title, args.description].filter(Boolean).join(". "),
      type: "text",
      record: args,
      rules: { includeWhen: { isPublished: true } },
    });
    return id;
  },
});

export const removeProduct = mutation({
  args: { id: v.id("products") },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id);
    await ctx.db.delete(id);
    if (row) {
      await scheduleDeleteDocument(ctx, components.galya, {
        tableName: "products",
        documentId: id,
      });
    }
  },
});
```

The component stores `tableName + documentId → galyaEntityId` in its own `syncedDocuments` table. You do not have to add a Galya id column on the host (you still can).

Re-index sends the prior Galya id so Galya updates in place. Content is sent with `skip_url_fetch: true` (inline text is the embed source). Do not send the old catalog `domain` field (`restaurants` / `ecommerce`); that is not on `ContentObject` anymore.

## Backfill

Use the host helper so `GALYA_API_KEY` is copied from the host env (component actions cannot read it):

```ts
import { runBackfillPage } from "@galya/convex";

await runBackfillPage(ctx, components.galya, {
  items: page.map((row) => ({
    tableName: "products",
    documentId: row._id,
    url: row.url,
    content: row.title,
    type: "text",
  })),
});
```

Large pages call `POST /v1/entity/batch`. If Galya returns `202` + `job_id`, the component schedules `pollBatchJob` against `GET /v1/entity/batch/jobs/{id}` (not `/v1/entity/jobs/{id}`).

## Search, rerank, ask, explain, link

These are **actions**. Wrap them in your own public actions and call the helpers from `@galya/convex` (they inject host env). The browser then uses `useAction` on *your* actions.

Do not `ctx.runAction(components.galya.search, …)` without `credentials` — the component will not see `GALYA_API_KEY`.

```ts
import { runAsk, runExplain, runLink, runRerank, runSearch } from "@galya/convex";

const { results } = await runSearch(ctx, components.galya, {
  userId: identity.subject,
  query: "calm coastal interior",
});

const ranked = await runRerank(ctx, components.galya, {
  userId: identity.subject,
  candidates: products.map((p) => ({
    url: p.url,
    type: "text",
    content: p.title,
    documentId: p._id,
  })),
});

await runAsk(ctx, components.galya, {
  userId: identity.subject,
  query: "What kind of stay would this person enjoy?",
});

await runExplain(ctx, components.galya, {
  userId: identity.subject,
  query: "Why these listings?",
  domain: "discovery",
  task: "commerce-agent",
});

await runLink(ctx, components.galya, {
  userId: identity.subject,
  tableName: "products",
  documentId: productId,
});
```

`userId` should be the same string you pass to `@galya/sdk` and to `runEnsureUser` (`POST /v1/entity` type `user`). If omitted, the component uses `ctx.auth.getUserIdentity().subject`.

Helpers: `scheduleIndexDocument`, `scheduleDeleteDocument`, `runBackfillPage`, `runEnsureUser`, `runLink`, `runSearch`, `runRerank`, `runAsk`, `runExplain`.

### search vs rerank vs ask vs explain


| Action    | Use when                                                                     |
| --------- | ---------------------------------------------------------------------------- |
| `search`  | Galya recalls + ranks the workspace catalog                                  |
| `rerank`  | You already have candidates (Convex query / filters); Galya only reorders    |
| `ask`     | Natural-language answer personalized to the user (`POST /v1/ask`)            |
| `explain` | Agent-facing affinity prose (`POST /v1/explain`); optional `domain` / `task` |


`explain` `domain` is `discovery`  `design`  `decisions`  `data` — not a catalog category.

## Browser SDK

Keep `@galya/sdk` in React with a **publishable** key. Align `data-galya-id` with the Convex document id (also sent as `content.id` on index). See [SPA frameworks](https://docs.galya.io/sdks/browser/spa-frameworks).

## Example

See `[examples/taste-catalog](./examples/taste-catalog)`.

## License

MIT