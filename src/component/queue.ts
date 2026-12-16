/**
 * Durable delivery to Galya. Host mutations enqueue items and interactions in
 * their own transaction; a scheduled flush sends them in batches with retries.
 */
import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import { env, internalAction, internalMutation, mutation, query, type MutationCtx } from "./_generated/server.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import { GalyaApiError, GalyaHttp } from "../core/http.js";
import { deleteItem, deleteUser, upsertItems, user, type Interaction, type Item } from "../core/api.js";

const MAX_ATTEMPTS = 8;
const ITEM_BATCH = 100; // POST /v1/item limit
const EVENT_BATCH = 500; // POST /v1/user interactions limit
const SEND_CONCURRENCY = 8;
const STALE_MS = 10 * 60_000;
const backoff = (attempt: number) => Math.min(30 * 60_000, 2_000 * 2 ** attempt);

export const itemValidator = v.object({
  id: v.string(),
  title: v.optional(v.string()),
  text: v.optional(v.string()),
  image_url: v.optional(v.string()),
  metadata: v.optional(v.any()),
  readout: v.optional(v.any()),
});

export const interactionValidator = v.object({
  item_id: v.string(),
  tag: v.string(),
  id: v.optional(v.string()),
  at: v.optional(v.string()),
  dwell_ms: v.optional(v.number()),
  context: v.optional(v.any()),
});

function http() {
  return new GalyaHttp({ apiKey: env.GALYA_API_KEY, workspaceId: env.GALYA_WORKSPACE_ID, baseUrl: env.GALYA_API_BASE_URL, timeoutMs: 20_000 });
}

async function bump(ctx: MutationCtx, key: string, by = 1) {
  if (!by) return;
  const row = await ctx.db.query("counters").withIndex("by_key", (q) => q.eq("key", key)).unique();
  if (row) await ctx.db.patch(row._id, { value: row.value + by });
  else await ctx.db.insert("counters", { key, value: by });
}

async function ensureRunner(ctx: MutationCtx, delayMs = 0) {
  const now = Date.now();
  const runner = await ctx.db.query("runner").first();
  if (runner?.active && now - runner.since < STALE_MS) return;
  if (runner) await ctx.db.patch(runner._id, { active: true, since: now });
  else await ctx.db.insert("runner", { active: true, since: now });
  await ctx.scheduler.runAfter(delayMs, internal.queue.flush, {});
}

/* ---------------- enqueue (call from host mutations) ---------------- */

export const enqueueItems = mutation({
  args: { schema: v.string(), items: v.array(itemValidator) },
  handler: async (ctx, { schema, items }): Promise<null> => {
    const now = Date.now();
    for (const item of items) {
      const row = await ctx.db.query("items").withIndex("by_item", (q) => q.eq("schema", schema).eq("itemId", item.id)).unique();
      if (!row) {
        await ctx.db.insert("items", { schema, itemId: item.id, op: "upsert", item, state: "queued", attempts: 0, nextAttemptAt: now, updatedAt: now });
        continue;
      }
      // Omitted fields are kept by Galya, so merge rather than replace.
      const merged = row.op === "upsert" ? { ...row.item, ...item } : item;
      const sending = row.state === "sending";
      await ctx.db.patch(row._id, {
        op: "upsert",
        item: merged,
        updatedAt: now,
        ...(sending ? { requeue: true } : { state: "queued" as const, attempts: 0, nextAttemptAt: now, lastError: undefined }),
      });
    }
    if (items.length) await ensureRunner(ctx);
    return null;
  },
});

export const enqueueDeleteItem = mutation({
  args: { schema: v.string(), itemId: v.string() },
  handler: async (ctx, { schema, itemId }): Promise<null> => {
    const now = Date.now();
    const row = await ctx.db.query("items").withIndex("by_item", (q) => q.eq("schema", schema).eq("itemId", itemId)).unique();
    const patch = { op: "delete" as const, item: { id: itemId }, updatedAt: now };
    if (!row) await ctx.db.insert("items", { schema, itemId, ...patch, state: "queued", attempts: 0, nextAttemptAt: now });
    else if (row.state === "sending") await ctx.db.patch(row._id, { ...patch, requeue: true });
    else await ctx.db.patch(row._id, { ...patch, state: "queued", attempts: 0, nextAttemptAt: now, lastError: undefined });
    await ensureRunner(ctx);
    return null;
  },
});

export const enqueueInteractions = mutation({
  args: { userId: v.string(), schema: v.string(), interactions: v.array(interactionValidator) },
  handler: async (ctx, { userId, schema, interactions }): Promise<string[]> => {
    const now = Date.now();
    const ids: string[] = [];
    for (const i of interactions) {
      const rowId: Id<"events"> = await ctx.db.insert("events", { kind: "interaction", userId, schema, interaction: i, state: "queued", attempts: 0, nextAttemptAt: now });
      // The row id is a stable idempotency key across retries.
      const id = i.id ?? `cvx_${rowId}`;
      if (!i.id) await ctx.db.patch(rowId, { interaction: { ...i, id } });
      ids.push(id);
    }
    if (interactions.length) await ensureRunner(ctx);
    return ids;
  },
});

export const enqueueDeleteUser = mutation({
  args: { userId: v.string() },
  handler: async (ctx, { userId }): Promise<null> => {
    // Drop anything still queued for this user; the erasure covers it.
    for (const row of await ctx.db.query("events").withIndex("by_user", (q) => q.eq("userId", userId)).collect()) {
      if (row.state !== "sending") await ctx.db.delete(row._id);
    }
    await ctx.db.insert("events", { kind: "delete_user", userId, schema: "", state: "queued", attempts: 0, nextAttemptAt: Date.now() });
    await ensureRunner(ctx);
    return null;
  },
});

/* ---------------- status ---------------- */

export const status = query({
  args: {},
  handler: async (ctx) => {
    const count = async (table: "items" | "events", state: Doc<"items">["state"]) =>
      (await ctx.db.query(table).withIndex("by_state", (q) => q.eq("state", state)).take(10_001)).length;
    const counters: Record<string, number> = {};
    for (const c of await ctx.db.query("counters").collect()) counters[c.key] = c.value;
    const failedItems = await ctx.db.query("items").withIndex("by_state", (q) => q.eq("state", "failed")).take(10);
    const failedEvents = await ctx.db.query("events").withIndex("by_state", (q) => q.eq("state", "failed")).take(10);
    return {
      items: { queued: await count("items", "queued"), sending: await count("items", "sending"), sent: await count("items", "sent"), failed: await count("items", "failed") },
      events: { queued: await count("events", "queued"), sending: await count("events", "sending"), failed: await count("events", "failed") },
      counters,
      recentFailures: [
        ...failedItems.map((r) => ({ kind: `item ${r.op}`, id: r.itemId, error: r.lastError })),
        ...failedEvents.map((r) => ({ kind: r.kind, id: r.kind === "interaction" ? `${r.userId} ${r.interaction?.item_id}` : r.userId, error: r.lastError })),
      ],
    };
  },
});

/** Items with a given Galya readout status after their last send (pending, ready, failed). */
export const itemSync = query({
  args: { schema: v.string(), itemIds: v.array(v.string()) },
  handler: async (ctx, { schema, itemIds }) => {
    const out: Record<string, { state: string; galyaStatus?: string; error?: string }> = {};
    for (const id of itemIds) {
      const r = await ctx.db.query("items").withIndex("by_item", (q) => q.eq("schema", schema).eq("itemId", id)).unique();
      if (r) out[id] = { state: r.state, galyaStatus: r.galyaStatus, error: r.lastError };
    }
    return out;
  },
});

export const retryFailed = mutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    let n = 0;
    for (const table of ["items", "events"] as const) {
      for (const r of await ctx.db.query(table).withIndex("by_state", (q) => q.eq("state", "failed")).take(2000)) {
        await ctx.db.patch(r._id, { state: "queued", attempts: 0, nextAttemptAt: Date.now() });
        n++;
      }
    }
    if (n) await ensureRunner(ctx);
    return n;
  },
});

/** Send now instead of waiting for the scheduled flush. */
export const kick = mutation({ args: {}, handler: async (ctx): Promise<null> => (await ensureRunner(ctx), null) });

/* ---------------- delivery ---------------- */

export const claim = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    // Recover rows left in "sending" by a flush that died.
    for (const table of ["items", "events"] as const) {
      for (const r of await ctx.db.query(table).withIndex("by_state", (q) => q.eq("state", "sending")).take(200)) {
        if (now - (r.claimedAt ?? 0) > STALE_MS) await ctx.db.patch(r._id, { state: "queued", nextAttemptAt: now });
      }
    }
    const items = await ctx.db.query("items").withIndex("by_state", (q) => q.eq("state", "queued").lte("nextAttemptAt", now)).take(ITEM_BATCH * 4);
    const events = await ctx.db.query("events").withIndex("by_state", (q) => q.eq("state", "queued").lte("nextAttemptAt", now)).take(EVENT_BATCH * 2);
    for (const r of [...items, ...events]) await ctx.db.patch(r._id, { state: "sending", claimedAt: now });
    return {
      items: items.map((r) => ({ _id: r._id, schema: r.schema, op: r.op, item: r.item as Item, attempts: r.attempts })),
      events: events.map((r) => ({ _id: r._id, kind: r.kind, userId: r.userId, schema: r.schema, interaction: r.interaction as Interaction | undefined, attempts: r.attempts })),
    };
  },
});

const outcome = v.object({
  ok: v.boolean(),
  retry: v.optional(v.boolean()),
  error: v.optional(v.string()),
  galyaStatus: v.optional(v.string()),
});

export const complete = internalMutation({
  args: {
    items: v.array(v.object({ _id: v.id("items"), attempts: v.number(), outcome })),
    events: v.array(v.object({ _id: v.id("events"), attempts: v.number(), outcome, interactionStatus: v.optional(v.string()) })),
  },
  handler: async (ctx, args): Promise<null> => {
    const now = Date.now();
    const tally: Record<string, number> = {};
    const add = (k: string) => (tally[k] = (tally[k] ?? 0) + 1);
    for (const { _id, attempts, outcome: o } of args.items) {
      const row = await ctx.db.get(_id);
      if (!row) continue;
      if (row.requeue) {
        await ctx.db.patch(_id, { state: "queued", requeue: false, attempts: 0, nextAttemptAt: now, claimedAt: undefined });
        continue;
      }
      if (o.ok) {
        add(row.op === "delete" ? "items:deleted" : "items:sent");
        if (row.op === "delete") await ctx.db.delete(_id);
        else await ctx.db.patch(_id, { state: "sent", attempts: attempts + 1, galyaStatus: o.galyaStatus, lastError: undefined, claimedAt: undefined });
      } else if (o.retry && attempts + 1 < MAX_ATTEMPTS) {
        await ctx.db.patch(_id, { state: "queued", attempts: attempts + 1, nextAttemptAt: now + backoff(attempts), lastError: o.error, claimedAt: undefined });
      } else {
        add("items:failed");
        await ctx.db.patch(_id, { state: "failed", attempts: attempts + 1, lastError: o.error, claimedAt: undefined });
      }
    }
    for (const { _id, attempts, outcome: o, interactionStatus } of args.events) {
      const row = await ctx.db.get(_id);
      if (!row) continue;
      if (o.ok) {
        add(row.kind === "delete_user" ? "users:deleted" : `interactions:${interactionStatus ?? "recorded"}`);
        await ctx.db.delete(_id);
      } else if (o.retry && attempts + 1 < MAX_ATTEMPTS) {
        await ctx.db.patch(_id, { state: "queued", attempts: attempts + 1, nextAttemptAt: now + backoff(attempts), lastError: o.error, claimedAt: undefined });
      } else {
        add(row.kind === "delete_user" ? "users:failed" : "interactions:failed");
        await ctx.db.patch(_id, { state: "failed", attempts: attempts + 1, lastError: o.error, claimedAt: undefined });
      }
    }
    for (const [k, n] of Object.entries(tally)) await bump(ctx, k, n);
    return null;
  },
});

export const finishRun = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const now = Date.now();
    const runner = await ctx.db.query("runner").first();
    const next = [
      await ctx.db.query("items").withIndex("by_state", (q) => q.eq("state", "queued")).first(),
      await ctx.db.query("events").withIndex("by_state", (q) => q.eq("state", "queued")).first(),
    ].filter((r): r is NonNullable<typeof r> => r !== null);
    if (!next.length) {
      if (runner) await ctx.db.patch(runner._id, { active: false, since: now });
      return null;
    }
    const at = Math.min(...next.map((r) => r.nextAttemptAt));
    if (runner) await ctx.db.patch(runner._id, { active: true, since: now });
    await ctx.scheduler.runAfter(Math.max(0, at - now), internal.queue.flush, {});
    return null;
  },
});

type Outcome = { ok: boolean; retry?: boolean; error?: string; galyaStatus?: string };
const failure = (e: unknown): Outcome =>
  e instanceof GalyaApiError ? { ok: false, retry: e.retryable, error: `${e.status || ""} ${e.code ?? ""} ${e.message}`.trim() } : { ok: false, retry: true, error: String(e) };

async function pool<T>(tasks: (() => Promise<T>)[], n: number): Promise<T[]> {
  const out: T[] = new Array(tasks.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, async () => {
    while (i < tasks.length) {
      const k = i++;
      out[k] = await tasks[k]!();
    }
  }));
  return out;
}

export const flush = internalAction({
  args: {},
  handler: async (ctx): Promise<null> => {
    const started = Date.now();
    let client: GalyaHttp | null = null;
    let configError: string | null = null;
    try {
      client = http();
    } catch (e) {
      configError = e instanceof Error ? e.message : String(e);
    }
    while (Date.now() - started < 8 * 60_000) {
      const batch = await ctx.runMutation(internal.queue.claim, {});
      if (!batch.items.length && !batch.events.length) break;
      const itemResults: { _id: Id<"items">; attempts: number; outcome: Outcome }[] = [];
      const eventResults: { _id: Id<"events">; attempts: number; outcome: Outcome; interactionStatus?: string }[] = [];
      if (!client) {
        const o = { ok: false, retry: false, error: configError ?? "not configured" };
        await ctx.runMutation(internal.queue.complete, {
          items: batch.items.map((r) => ({ _id: r._id, attempts: r.attempts, outcome: o })),
          events: batch.events.map((r) => ({ _id: r._id, attempts: r.attempts, outcome: o })),
        });
        continue;
      }
      const c = client;

      // Items first, so interactions in the same flush find them.
      const tasks: (() => Promise<void>)[] = [];
      const upserts = new Map<string, typeof batch.items>();
      for (const r of batch.items) {
        if (r.op === "delete") {
          tasks.push(async () => {
            try {
              await deleteItem(c, r.item.id);
              itemResults.push({ _id: r._id, attempts: r.attempts, outcome: { ok: true } });
            } catch (e) {
              const notFound = e instanceof GalyaApiError && e.status === 404;
              itemResults.push({ _id: r._id, attempts: r.attempts, outcome: notFound ? { ok: true } : failure(e) });
            }
          });
        } else upserts.set(r.schema, [...(upserts.get(r.schema) ?? []), r]);
      }
      for (const [schema, rows] of upserts) {
        for (let i = 0; i < rows.length; i += ITEM_BATCH) {
          const chunk = rows.slice(i, i + ITEM_BATCH);
          tasks.push(async () => {
            try {
              const res = await upsertItems(c, { schema, items: chunk.map((r) => r.item) });
              const byId = new Map(res.items.map((x) => [x.id, x]));
              for (const r of chunk) {
                const s = byId.get(r.item.id);
                itemResults.push({ _id: r._id, attempts: r.attempts, outcome: s?.status === "failed" ? { ok: true, galyaStatus: "failed", error: s.error } : { ok: true, galyaStatus: s?.status } });
              }
            } catch (e) {
              const o = failure(e);
              for (const r of chunk) itemResults.push({ _id: r._id, attempts: r.attempts, outcome: o });
            }
          });
        }
      }
      await pool(tasks, SEND_CONCURRENCY);

      const deletes = batch.events.filter((r) => r.kind === "delete_user");
      const groups = new Map<string, typeof batch.events>();
      for (const r of batch.events) {
        if (r.kind !== "interaction") continue;
        const k = `${r.schema}\u0000${r.userId}`;
        groups.set(k, [...(groups.get(k) ?? []), r]);
      }
      const eventTasks: (() => Promise<void>)[] = deletes.map((r) => async () => {
        try {
          await deleteUser(c, r.userId);
          eventResults.push({ _id: r._id, attempts: r.attempts, outcome: { ok: true } });
        } catch (e) {
          const notFound = e instanceof GalyaApiError && e.status === 404;
          eventResults.push({ _id: r._id, attempts: r.attempts, outcome: notFound ? { ok: true } : failure(e) });
        }
      });
      for (const rows of groups.values()) {
        for (let i = 0; i < rows.length; i += EVENT_BATCH) {
          const chunk = rows.slice(i, i + EVENT_BATCH);
          eventTasks.push(async () => {
            try {
              const res = await user(c, { user_id: chunk[0]!.userId, schema: chunk[0]!.schema, interactions: chunk.map((r) => r.interaction!) });
              const byId = new Map((res.interactions ?? []).map((x) => [x.id, x]));
              for (const r of chunk) {
                const s = byId.get(r.interaction!.id)?.status ?? "recorded";
                // item_unknown: the item may still be on its way (queued or retrying). Retry, then give up.
                eventResults.push(
                  s === "item_unknown"
                    ? { _id: r._id, attempts: r.attempts, outcome: { ok: false, retry: true, error: `item_unknown: ${r.interaction!.item_id} is not in Galya; sync the item first` } }
                    : { _id: r._id, attempts: r.attempts, outcome: { ok: true }, interactionStatus: s },
                );
              }
            } catch (e) {
              const o = failure(e);
              for (const r of chunk) eventResults.push({ _id: r._id, attempts: r.attempts, outcome: o });
            }
          });
        }
      }
      await pool(eventTasks, SEND_CONCURRENCY);
      await ctx.runMutation(internal.queue.complete, { items: itemResults, events: eventResults });
    }
    await ctx.runMutation(internal.queue.finishRun, {});
    return null;
  },
});
