/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import schema from "../../src/component/schema.ts";
import { api, internal } from "../../src/component/_generated/api.ts";

const modules = import.meta.glob("../../src/component/**/*.ts");

function init() {
  return convexTest(schema, modules);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test("mapping upsert then get by table and document id", async () => {
  const t = init();
  await t.mutation(internal.mapping.upsert, {
    tableName: "products",
    documentId: "p1",
    url: "https://example.com/p1",
    galyaEntityId: "ent_1",
    contentType: "text",
  });
  const row = await t.query(api.mapping.get, {
    tableName: "products",
    documentId: "p1",
  });
  expect(row?.galyaEntityId).toBe("ent_1");
  expect(row?.url).toBe("https://example.com/p1");
});

test("indexDocument stores Galya id from POST /entity", async () => {
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(JSON.stringify({ id: "ent_1", entity_id: "ent_1", created: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
  );
  const t = init();
  const result = await t.action(api.galya.indexDocument, {
    tableName: "products",
    documentId: "p1",
    url: "https://example.com/p1",
    content: "Oak chair",
    credentials: { apiKey: "galya_wsk_test" },
  });
  expect(result.galyaEntityId).toBe("ent_1");
  const row = await t.query(api.mapping.get, {
    tableName: "products",
    documentId: "p1",
  });
  expect(row?.galyaEntityId).toBe("ent_1");
});

test("deleteDocument removes mapping after DELETE /entity", async () => {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (method === "POST" && url.includes("/entity")) {
      return new Response(JSON.stringify({ id: "ent_1", entity_id: "ent_1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  const t = init();
  await t.action(api.galya.indexDocument, {
    tableName: "products",
    documentId: "p1",
    url: "https://example.com/p1",
    content: "Oak chair",
    credentials: { apiKey: "galya_wsk_test" },
  });
  const deleted = await t.action(api.galya.deleteDocument, {
    tableName: "products",
    documentId: "p1",
    credentials: { apiKey: "galya_wsk_test" },
  });
  expect(deleted.deleted).toBe(true);
  const row = await t.query(api.mapping.get, {
    tableName: "products",
    documentId: "p1",
  });
  expect(row).toBeNull();
});
