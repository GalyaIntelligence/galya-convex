# Agent prompt: integrate Galya into a Convex app

Copy everything below the line into your coding agent (Claude Code, Cursor, Codex, ...) from the root of a Convex project. Replace nothing; the agent will ask for the key.

---

You are integrating Galya into this Convex app using the `@galya/convex` component. Galya ranks products by each shopper's taste. It needs three things from the app: the catalog, what shoppers do, and calls to rank lists. Work through the steps in order, verify each one, and do not skip the checks.

## Ground rules

- Read `node_modules/@galya/convex/README.md` after installing, and use https://galya.io/docs as the API reference. Do not guess endpoint shapes; the component wraps them.
- If the project has `AGENTS.md`, `CLAUDE.md` or Convex docs in `node_modules/convex/docs`, follow them.
- The API key is a server secret. Store it only with `npx convex env set`. Never put it in client code, `.env.local`, logs, or git.
- Send no personal data to Galya: no names, emails, addresses or phone numbers. Shopper ids must be anonymous ids the app already has.
- Never let Galya slow down or break a write. Product and event writes go through the component's queue (`upsertItems`, `record`), which is called from mutations and sends in the background. Ranking calls happen only in actions, and the app must render its own order whenever `source` is `"fallback"`.
- Keep changes small and reviewable. Do not refactor unrelated code.

## 1. Explore

Find and list, with file paths:
- where products (or whatever the app sells) are created, updated and deleted;
- the single place, or every place, where shopper behavior is recorded (views, likes or favorites, add to cart, purchases, unlikes);
- where shopper ids come from, and confirm they are anonymous;
- every list the storefront orders: home feed, category or collection pages, search results, "similar" or "you may also like".

If behavior is recorded in many places, propose one helper that they all call, and get it working before adding Galya.

## 2. Install and configure

```bash
npm install github:GalyaIntelligence/galya-convex
```

Add the component in `convex/convex.config.ts` (create it if missing; merge with any existing `app.use` calls):

```ts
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

Ask the user for their Galya workspace secret (`galya_sk_...`) and have them run, or run with their approval:

```bash
npx convex env set GALYA_API_KEY galya_sk_...
```

Create `convex/galya.ts`:

```ts
import { Galya, type Item } from "@galya/convex";
import { components } from "./_generated/api";

export const galya = new Galya(components.galya, { schema: "fashion" });
```

Use the schema that fits the catalog: `fashion` for apparel and accessories. `galya.schemas(ctx)` (from an action) lists what the workspace has. Ask the user if unsure.

Check: `npx convex dev` (or the project's dev command) deploys without errors and shows the `galya` component installed.

## 3. Catalog

In `convex/galya.ts`, write `toItem(product): Item`:
- `id`: the product's stable id (SKU or id), letters, digits and `_ . : -` only;
- `title`: brand and name;
- `text`: description, details, materials, colors, and anything else a stylist would read;
- `image_url`: the primary product image (public https);
- `metadata`: filterable fields such as category, price, vendor, in_stock. Set `product_id` if variants share a product.

Then:
- call `galya.upsertItems(ctx, toItem(product))` in every mutation that creates or updates a product;
- call `galya.deleteItem(ctx, id)` where products are removed for good;
- add an `internalMutation` `syncCatalog` that sends every existing product (`galya.upsertItems` batches for you), and run it once with `npx convex run galya:syncCatalog`.

Check: add a `status` query (`galya.status(ctx)`) and run it until `items.queued` is 0 and `items.failed` is 0. Then call `galya.listItems(ctx, { status: "pending" })` from an action until it is empty. Galya reads each product in the background; this can take several minutes the first time. Report any items with `status: "failed"` and their errors.

## 4. Shopper behavior

In the place where behavior is recorded, after the app's own write, call:

```ts
await galya.record(ctx, shopperId, {
  id: eventId,                          // the app's own event id, as a string
  item_id: productId,                   // the same id used in toItem
  tag: "viewed",                        // plain language, see below
  at: new Date(timestamp).toISOString(),
});
```

Map each event to a plain-language tag: `"viewed"`, `"liked"` (favorite, wishlist), `"unliked"`, `"added to bag"`, `"bought"`, `"skipped"`. If the app records how long a product was looked at, pass `dwell_ms`. Always pass a stable `id`.

If the app has existing history, add an `internalMutation` `backfill` that pages through stored events (a few hundred per page, scheduling itself for the next page) and calls `galya.record` with each event's original id and time. Run it once. It is safe to re-run.

Check: run `status` until `events.queued` is 0. `counters` should show `interactions:recorded` and `interactions:item_pending` (events for items Galya is still reading; they count once the item is ready). `interactions:failed` should be 0; if not, read `recentFailures`.

## 5. Ranking

For each list found in step 1, inside the action that builds it (convert a query into an action if needed, keeping the query as the fallback source):

- Category, collection, search results and "similar" lists: the app keeps choosing candidates; Galya orders them.
  ```ts
  const r = await galya.rerank(ctx, { userId: shopperId, itemIds: candidates.map((p) => p.id) });
  const ordered = r.ids.map((id) => byId.get(id)).filter(Boolean);
  ```
- Home or "for you" feed: `galya.recommend(ctx, { userId: shopperId, limit: 24 })`, then append the app's default list for anything missing.
- Search by meaning: `galya.search(ctx, { query, userId: shopperId })` can replace or follow the app's keyword search. Keep the keyword search as the fallback.

Rules:
- If `r.source === "fallback"`, render the app's original order. Log `r.error` server side.
- If `r.stateSource` is `"cold_start"` or `"pooled"`, Galya has no history for this shopper yet. Use the app's default order or label, not "personalized".
- Never call Galya from a query or from the browser.

## 6. Verify end to end

1. Browse as a fresh shopper: lists show the app's default order.
2. View, like and add to bag several products of one clear style (for example, all black and minimal). Wait a few seconds.
3. Reload: the home feed and category pages should now lean toward that style. Call `galya.taste(ctx, shopperId)` and check that the summary matches what you did.
4. Repeat with a second shopper and a different style. Their lists should differ.
5. Set an invalid key (`npx convex env set GALYA_API_KEY galya_sk_invalid`), reload: every list still renders in the app's order and writes still succeed. `status` shows failures with `401`. Restore the key, call `galya.retryFailed`, and confirm `status` clears.
6. Run the project's typecheck, lint and tests.

## 7. Report back

Write a short report:
- what you changed, file by file;
- how each list is ordered now and what happens on fallback;
- results of every check above, with numbers from `status`;
- anything in the docs or the component that was unclear, wrong or missing, and every assumption you made.
