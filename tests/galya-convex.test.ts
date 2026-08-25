import assert from "node:assert/strict";
import { test } from "node:test";
import { GalyaApiError } from "@galya/agents";
import {
  askTaste,
  attachDocumentIds,
  createGalyaClient,
  deleteContent,
  ensureUser,
  explainTaste,
  getBatchJob,
  indexContent,
  isBatchJobAccepted,
  linkTaste,
  rerankTaste,
  searchTaste,
  shouldSync,
  submitBatch,
  toContentObject,
} from "../src/core/index.ts";

const TEST_KEY = "galya_wsk_test";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function mockFetch(handler: (url: string, init?: RequestInit) => unknown) {
  const calls: { url: string; method?: string; body?: string }[] = [];
  const fetchFn: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, method: init?.method, body: typeof init?.body === "string" ? init.body : undefined });
    const result = handler(url, init);
    return result instanceof Response ? result : jsonResponse(result);
  };
  return { fetch: fetchFn, calls };
}

function client(fetch: typeof fetch) {
  return createGalyaClient({ apiKey: TEST_KEY, fetch });
}

test("missing apiKey throws", () => {
  const prev = process.env.GALYA_API_KEY;
  delete process.env.GALYA_API_KEY;
  try {
    assert.throws(() => createGalyaClient({}), /GALYA_API_KEY is required/);
  } finally {
    if (prev !== undefined) process.env.GALYA_API_KEY = prev;
  }
});

test("publishable keys are rejected", () => {
  assert.throws(
    () => createGalyaClient({ apiKey: "galya_wpub_test" }),
    /publishable keys are for browser ingest only/,
  );
});

test("toContentObject sets skip_url_fetch and omits catalog domain", () => {
  const obj = toContentObject({
    url: "https://example.com/listing",
    type: "text",
    content: "Coastal loft",
    contentId: "listing-1",
  });
  assert.equal(obj.skip_url_fetch, true);
  assert.equal(obj.id, "listing-1");
  assert.equal("domain" in obj, false);
});

test("indexContent POSTs /entity with skip_url_fetch and optional existing id", async () => {
  const { fetch, calls } = mockFetch(() => ({ id: "ent_1", entity_id: "ent_1", created: true }));
  const result = await indexContent(client(fetch), {
    url: "https://example.com/a",
    type: "text",
    content: "Oak credenza",
    galyaEntityId: "ent_existing",
  });
  assert.equal(result.galyaEntityId, "ent_1");
  assert.equal(calls.length, 1);
  assert.match(calls[0]!.url, /\/entity$/);
  assert.equal(calls[0]!.method, "POST");
  const body = JSON.parse(calls[0]!.body!);
  assert.equal(body.id, "ent_existing");
  assert.equal(body.content.skip_url_fetch, true);
  assert.equal(body.content.domain, undefined);
  assert.equal(body.content.url, "https://example.com/a");
});

test("deleteContent DELETEs /entity?entity_id=", async () => {
  const { fetch, calls } = mockFetch(() => ({ success: true }));
  await deleteContent(client(fetch), "ent_1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.method, "DELETE");
  assert.match(calls[0]!.url, /\/entity\?entity_id=ent_1/);
});

test("submitBatch POSTs /entity/batch and returns job_id when async", async () => {
  const { fetch, calls } = mockFetch(() => ({
    job_id: "job-1",
    status: "Submitted",
    status_path: "/v1/entity/batch/jobs/job-1",
  }));
  const submitted = await submitBatch(client(fetch), [
    { url: "https://example.com/a", type: "text", content: "A" },
    { url: "https://example.com/b", type: "text", content: "B", galyaEntityId: "ent_b" },
  ]);
  assert.equal(submitted.status, "submitted");
  if (submitted.status === "submitted") assert.equal(submitted.jobId, "job-1");
  assert.match(calls[0]!.url, /\/entity\/batch$/);
  const body = JSON.parse(calls[0]!.body!);
  assert.deepEqual(body.ids, [null, "ent_b"]);
  assert.equal(body.content[0].skip_url_fetch, true);
});

test("isBatchJobAccepted is false when results are present", () => {
  assert.equal(isBatchJobAccepted({ results: [{ entity_id: "e1", created: true }] }), false);
});

test("getBatchJob polls /entity/batch/jobs/{id} not /entity/jobs/{id}", async () => {
  const { fetch, calls } = mockFetch(() => ({
    results: [{ entity_id: "e1", created: true }],
  }));
  const job = await getBatchJob(client(fetch), "job-1");
  assert.match(calls[0]!.url, /\/entity\/batch\/jobs\/job-1/);
  assert.equal(calls[0]!.url.includes("/entity/jobs/"), false);
  assert.ok(Array.isArray((job as { results: unknown[] }).results));
});

test("searchTaste posts relative_to_entity_id on /search", async () => {
  const { fetch, calls } = mockFetch(() => ({ results: [{ id: "c1", name: "Loft", type: "content" }] }));
  await searchTaste(client(fetch), {
    relativeToEntityId: "user_1",
    query: "calm coastal",
  });
  const url = new URL(calls[0]!.url);
  assert.match(url.pathname, /\/search$/);
  assert.equal(url.searchParams.get("relative_to_entity_id"), "user_1");
  assert.equal(url.searchParams.get("in_terms_of_entity_type"), "content");
  assert.equal(JSON.parse(calls[0]!.body!).query, "calm coastal");
});

test("rerankTaste sends candidate ref = host document id", async () => {
  const { fetch, calls } = mockFetch(() => ({
    results: [{ id: "c1", url: "https://example.com/a", ref: "doc_1", type: "content" }],
  }));
  await rerankTaste(client(fetch), {
    relativeToEntityId: "user_1",
    candidates: [
      { url: "https://example.com/a", type: "text", documentId: "doc_1" },
    ],
  });
  const body = JSON.parse(calls[0]!.body!);
  assert.equal(body.candidates[0].ref, "doc_1");
  assert.equal(body.candidates[0].skip_url_fetch, true);
  assert.match(calls[0]!.url, /\/rerank/);
});

test("attachDocumentIds prefers ref then galya id then url", () => {
  const mapped = attachDocumentIds(
    [
      { id: "ent_1", name: "A", type: "content" },
      { id: "ent_2", name: "B", type: "content", url: "https://b" } as never,
    ],
    {
      byGalyaId: new Map([["ent_1", "doc_1"]]),
      byUrl: new Map([["https://b", "doc_2"]]),
    },
  );
  assert.equal(mapped[0]!.documentId, "doc_1");
  assert.equal(mapped[1]!.documentId, "doc_2");
});

test("askTaste POSTs /ask with relative_to_entity_id", async () => {
  const { fetch, calls } = mockFetch(() => ({
    answer: { role: "assistant", content: [{ type: "text", text: "coastal" }] },
  }));
  await askTaste(client(fetch), {
    relativeToEntityId: "user_1",
    query: "What stay would they enjoy?",
  });
  const url = new URL(calls[0]!.url);
  assert.match(url.pathname, /\/ask$/);
  assert.equal(url.searchParams.get("relative_to_entity_id"), "user_1");
  assert.equal(JSON.parse(calls[0]!.body!).query, "What stay would they enjoy?");
});

test("explainTaste sends domain and task query params", async () => {
  const { fetch, calls } = mockFetch(() => ({ explanation: "prefers calm interiors" }));
  await explainTaste(client(fetch), {
    relativeToEntityId: "user_1",
    query: "Why coastal?",
    domain: "discovery",
    task: "commerce-agent",
  });
  const url = new URL(calls[0]!.url);
  assert.match(url.pathname, /\/explain$/);
  assert.equal(url.searchParams.get("relative_to_entity_id"), "user_1");
  assert.equal(url.searchParams.get("domain"), "discovery");
  assert.equal(url.searchParams.get("task"), "commerce-agent");
});

test("ensureUser GETs then POSTs on 404", async () => {
  let n = 0;
  const { fetch, calls } = mockFetch((url, init) => {
    n += 1;
    if (init?.method === undefined || init.method === "GET") {
      return jsonResponse({ error: "not found" }, 404);
    }
    return { id: "user_1", entity_id: "user_1", created: true };
  });
  const result = await ensureUser(client(fetch), { userId: "user_1", name: "Alex" });
  assert.equal(result.created, true);
  assert.equal(calls[0]!.method ?? "GET", "GET");
  assert.equal(calls[1]!.method, "POST");
  const body = JSON.parse(calls[1]!.body!);
  assert.equal(body.type, "user");
  assert.equal(body.id, "user_1");
  void n;
});

test("ensureUser does not create when GET succeeds", async () => {
  const { fetch, calls } = mockFetch(() => ({ id: "user_1", name: "Alex", type: "user" }));
  const result = await ensureUser(client(fetch), { userId: "user_1" });
  assert.equal(result.created, false);
  assert.equal(calls.length, 1);
});

test("linkTaste POSTs /entity/{parent}/link", async () => {
  const { fetch, calls } = mockFetch(() => ({
    parent_id: "user_1",
    entity_id: "ent_1",
    rel: "about",
    weight: 1,
    representation: "subspace",
    subspace_rank: 1,
  }));
  await linkTaste(client(fetch), { userId: "user_1", contentEntityId: "ent_1" });
  assert.equal(calls[0]!.method, "POST");
  assert.match(calls[0]!.url, /\/entity\/user_1\/link$/);
  assert.equal(JSON.parse(calls[0]!.body!).entity_id, "ent_1");
});

test("shouldSync includeWhen and excludeWhen", () => {
  const row = { is_published: true, status: "live" };
  assert.equal(shouldSync(row, { includeWhen: { is_published: true } }), true);
  assert.equal(shouldSync(row, { includeWhen: { is_published: false } }), false);
  assert.equal(shouldSync(row, { excludeWhen: { status: "draft" } }), true);
  assert.equal(shouldSync({ ...row, status: "draft" }, { excludeWhen: { status: "draft" } }), false);
});

test("GalyaApiError still thrown for non-404 getEntity failures", async () => {
  const { fetch } = mockFetch(() => jsonResponse({ error: "nope" }, 500));
  await assert.rejects(() => ensureUser(client(fetch), { userId: "user_1" }), (err: unknown) => {
    assert.ok(err instanceof GalyaApiError);
    assert.equal(err.status, 500);
    return true;
  });
});
