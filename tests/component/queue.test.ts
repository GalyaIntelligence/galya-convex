/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import schema from "../../src/component/schema.js";
import { api } from "../../src/component/_generated/api.js";

const modules = import.meta.glob("../../src/component/**/*.ts");

type Call = { method: string; path: string; body: any };
let calls: Call[];
let respond: (c: Call) => { status: number; body: unknown };

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

// Default fake Galya: accepts items as pending, records every interaction.
const galyaOk = (c: Call) => {
  if (c.path === "/v1/item") return { status: 202, body: { schema_id: c.body.schema, items: c.body.items.map((i: any) => ({ id: i.id, status: "pending" })) } };
  if (c.path === "/v1/user") return { status: 200, body: { user_id: c.body.user_id, interactions: (c.body.interactions ?? []).map((i: any) => ({ ...i, status: "recorded" })) } };
  if (c.path === "/v1/rerank") return { status: 200, body: { results: [{ entity_id: "b", score: 0.4, reason: "matches liked: Black" }, { entity_id: "a", score: 0.1 }], meta: { state_source: "model" } } };
  return { status: 404, body: { error: "not_found" } };
};

beforeEach(() => {
  vi.useFakeTimers();
  process.env.GALYA_API_KEY = "galya_sk_test";
  calls = [];
  respond = galyaOk;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const c = { method: init.method ?? "GET", path: new URL(url).pathname, body: init.body ? JSON.parse(init.body as string) : null };
    calls.push(c);
    const r = respond(c);
    if (r.status === 0) throw new TypeError("fetch failed");
    return json(r.status, r.body);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  delete process.env.GALYA_API_KEY;
});

const item = (id: string, extra: object = {}) => ({ id, title: `Item ${id}`, text: "Black wrap dress", image_url: `https://cdn.test/${id}.jpg`, ...extra });

describe("queue", () => {
  test("sends items before interactions, with idempotency ids, and counts outcomes", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(api.queue.enqueueItems, { schema: "fashion", items: [item("a"), item("b")] });
    const ids = await t.mutation(api.queue.enqueueInteractions, {
      userId: "shp_1",
      schema: "fashion",
      interactions: [{ item_id: "a", tag: "viewed" }, { item_id: "b", tag: "added to bag", id: "evt_mine" }],
    });
    expect(ids[1]).toBe("evt_mine");
    expect(ids[0]).toMatch(/^cvx_/);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(calls.map((c) => c.path)).toEqual(["/v1/item", "/v1/user"]);
    expect(calls[0]!.body).toMatchObject({ schema: "fashion", items: [{ id: "a" }, { id: "b" }] });
    expect(calls[1]!.body).toMatchObject({ user_id: "shp_1", schema: "fashion", interactions: [{ item_id: "a", tag: "viewed", id: ids[0] }, { id: "evt_mine" }] });

    const s = await t.query(api.queue.status, {});
    expect(s.items).toMatchObject({ queued: 0, sent: 2, failed: 0 });
    expect(s.events).toMatchObject({ queued: 0, failed: 0 });
    expect(s.counters).toMatchObject({ "items:sent": 2, "interactions:recorded": 2 });
    expect(await t.query(api.queue.itemSync, { schema: "fashion", itemIds: ["a"] })).toMatchObject({ a: { state: "sent", galyaStatus: "pending" } });
  });

  test("retries 5xx and network errors with backoff", async () => {
    const t = convexTest(schema, modules);
    let n = 0;
    respond = (c) => (c.path === "/v1/item" && n++ < 2 ? (n === 1 ? { status: 503, body: { error: "unavailable" } } : { status: 0, body: null }) : galyaOk(c));
    await t.mutation(api.queue.enqueueItems, { schema: "fashion", items: [item("a")] });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(calls.filter((c) => c.path === "/v1/item")).toHaveLength(3);
    expect((await t.query(api.queue.status, {})).items).toMatchObject({ sent: 1, failed: 0 });
  });

  test("does not retry 4xx; retryFailed requeues", async () => {
    const t = convexTest(schema, modules);
    respond = (c) => (c.path === "/v1/item" ? { status: 400, body: { error: "invalid_request", message: "id too long" } } : galyaOk(c));
    await t.mutation(api.queue.enqueueItems, { schema: "fashion", items: [item("a")] });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    let s = await t.query(api.queue.status, {});
    expect(s.items.failed).toBe(1);
    expect(s.recentFailures[0]!.error).toContain("id too long");
    expect(calls).toHaveLength(1);

    respond = galyaOk;
    expect(await t.mutation(api.queue.retryFailed, {})).toBe(1);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    s = await t.query(api.queue.status, {});
    expect(s.items).toMatchObject({ sent: 1, failed: 0 });
  });

  test("coalesces repeated upserts of one item into one send, merging fields", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(api.queue.enqueueItems, { schema: "fashion", items: [item("a")] });
    await t.mutation(api.queue.enqueueItems, { schema: "fashion", items: [{ id: "a", metadata: { price: 99 } }] });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const sends = calls.filter((c) => c.path === "/v1/item");
    expect(sends).toHaveLength(1);
    expect(sends[0]!.body.items).toEqual([{ ...item("a"), metadata: { price: 99 } }]);
  });

  test("item_unknown interactions are retried, then marked failed", async () => {
    const t = convexTest(schema, modules);
    respond = (c) =>
      c.path === "/v1/user" ? { status: 200, body: { interactions: c.body.interactions.map((i: any) => ({ ...i, status: "item_unknown" })) } } : galyaOk(c);
    await t.mutation(api.queue.enqueueInteractions, { userId: "shp_1", schema: "fashion", interactions: [{ item_id: "ghost", tag: "liked" }] });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const s = await t.query(api.queue.status, {});
    expect(s.events.failed).toBe(1);
    expect(s.recentFailures[0]!.error).toContain("item_unknown");
    expect(calls.filter((c) => c.path === "/v1/user").length).toBe(8);
  });

  test("a missing API key fails rows without calling Galya", async () => {
    const t = convexTest(schema, modules);
    delete process.env.GALYA_API_KEY;
    await t.mutation(api.queue.enqueueItems, { schema: "fashion", items: [item("a")] });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const s = await t.query(api.queue.status, {});
    expect(s.items.failed).toBe(1);
    expect(s.recentFailures[0]!.error).toContain("GALYA_API_KEY");
    expect(calls).toHaveLength(0);
  });

  test("erasing a user drops their queued events and sends DELETE", async () => {
    const t = convexTest(schema, modules);
    respond = (c) => (c.method === "DELETE" ? { status: 200, body: { deleted: true } } : galyaOk(c));
    await t.mutation(api.queue.enqueueInteractions, { userId: "shp_1", schema: "fashion", interactions: [{ item_id: "a", tag: "viewed" }] });
    await t.mutation(api.queue.enqueueDeleteUser, { userId: "shp_1" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["DELETE /v1/user/shp_1"]);
  });
});

describe("ranking", () => {
  test("rerank returns Galya's order and keeps candidates Galya did not return", async () => {
    const t = convexTest(schema, modules);
    const r = await t.action(api.api.rerank, { userId: "shp_1", itemIds: ["a", "b", "c"] });
    expect(r).toMatchObject({ source: "galya", ids: ["b", "a", "c"], stateSource: "model" });
    expect(r.ranked[0]).toMatchObject({ id: "b", reason: "matches liked: Black" });
    expect(calls[0]!.body).toEqual({ user_id: "shp_1", candidate_ids: ["a", "b", "c"] });
  });

  test("rerank falls back to the given order on error", async () => {
    const t = convexTest(schema, modules);
    respond = () => ({ status: 502, body: { error: "upstream" } });
    const r = await t.action(api.api.rerank, { userId: "shp_1", itemIds: ["a", "b", "c"] });
    expect(r).toMatchObject({ source: "fallback", ids: ["a", "b", "c"] });
    expect(r.error).toContain("502");
  });

  test("rerank with a where filter goes through POST /v1/user", async () => {
    const t = convexTest(schema, modules);
    respond = (c) => (c.path === "/v1/user" ? { status: 200, body: { ranked: [{ item_id: "c", score: 0.2 }], meta: { state_source: "cache" } } } : galyaOk(c));
    const r = await t.action(api.api.rerank, { userId: "shp_1", itemIds: ["a", "b", "c"], schema: "fashion", where: 'metadata.in_stock = true' });
    expect(r.ids).toEqual(["c", "a", "b"]);
    expect(calls[0]!.body).toMatchObject({ user_id: "shp_1", schema: "fashion", rank: { item_ids: ["a", "b", "c"], where: "metadata.in_stock = true" } });
  });
});
