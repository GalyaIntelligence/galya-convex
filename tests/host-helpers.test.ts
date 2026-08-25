import assert from "node:assert/strict";
import { test } from "node:test";
import {
  runBackfillPage,
  runEnsureUser,
  runLink,
  runSearch,
  scheduleDeleteDocument,
  scheduleIndexDocument,
} from "../src/client/index.ts";

const TEST_KEY = "galya_wsk_host";

function mockMutationCtx() {
  const scheduled: Array<{ ref: unknown; args: Record<string, unknown> }> = [];
  const ctx = {
    scheduler: {
      runAfter: async (_ms: number, ref: unknown, args: Record<string, unknown>) => {
        scheduled.push({ ref, args });
      },
    },
  };
  return { ctx, scheduled };
}

function mockActionCtx() {
  const ran: Array<{ ref: unknown; args: Record<string, unknown> }> = [];
  const ctx = {
    runAction: async (ref: unknown, args: Record<string, unknown>) => {
      ran.push({ ref, args });
      return { ok: true };
    },
  };
  return { ctx, ran };
}

const component = {
  galya: {
    indexDocument: { kind: "indexDocument" },
    deleteDocument: { kind: "deleteDocument" },
    backfillPage: { kind: "backfillPage" },
    ensureUser: { kind: "ensureUser" },
    link: { kind: "link" },
    search: { kind: "search" },
  },
};

test("scheduleIndexDocument injects GALYA_API_KEY from host env", async () => {
  const prev = process.env.GALYA_API_KEY;
  process.env.GALYA_API_KEY = TEST_KEY;
  try {
    const { ctx, scheduled } = mockMutationCtx();
    await scheduleIndexDocument(ctx as never, component as never, {
      tableName: "products",
      documentId: "p1",
      url: "https://example.com/p1",
      content: "Oak chair",
    });
    assert.equal(scheduled.length, 1);
    assert.equal((scheduled[0]!.args.credentials as { apiKey: string }).apiKey, TEST_KEY);
    assert.equal(scheduled[0]!.ref, component.galya.indexDocument);
  } finally {
    if (prev === undefined) delete process.env.GALYA_API_KEY;
    else process.env.GALYA_API_KEY = prev;
  }
});

test("scheduleIndexDocument skips when includeWhen does not match", async () => {
  const { ctx, scheduled } = mockMutationCtx();
  await scheduleIndexDocument(ctx as never, component as never, {
    tableName: "products",
    documentId: "p1",
    url: "https://example.com/p1",
    record: { isPublished: false },
    rules: { includeWhen: { isPublished: true } },
  });
  assert.equal(scheduled.length, 0);
});

test("scheduleDeleteDocument injects host credentials", async () => {
  const prev = process.env.GALYA_API_KEY;
  process.env.GALYA_API_KEY = TEST_KEY;
  try {
    const { ctx, scheduled } = mockMutationCtx();
    await scheduleDeleteDocument(ctx as never, component as never, {
      tableName: "products",
      documentId: "p1",
    });
    assert.equal((scheduled[0]!.args.credentials as { apiKey: string }).apiKey, TEST_KEY);
  } finally {
    if (prev === undefined) delete process.env.GALYA_API_KEY;
    else process.env.GALYA_API_KEY = prev;
  }
});

test("runLink / runSearch / runEnsureUser / runBackfillPage inject host credentials", async () => {
  const prev = process.env.GALYA_API_KEY;
  process.env.GALYA_API_KEY = TEST_KEY;
  try {
    const { ctx, ran } = mockActionCtx();
    await runLink(ctx as never, component as never, {
      userId: "user_1",
      tableName: "products",
      documentId: "p1",
    });
    await runSearch(ctx as never, component as never, { userId: "user_1", query: "calm" });
    await runEnsureUser(ctx as never, component as never, { userId: "user_1" });
    await runBackfillPage(ctx as never, component as never, {
      items: [{ tableName: "products", documentId: "p1", url: "https://example.com/p1" }],
    });
    assert.equal(ran.length, 4);
    for (const call of ran) {
      assert.equal((call.args.credentials as { apiKey: string }).apiKey, TEST_KEY);
    }
    assert.equal(ran[0]!.ref, component.galya.link);
  } finally {
    if (prev === undefined) delete process.env.GALYA_API_KEY;
    else process.env.GALYA_API_KEY = prev;
  }
});
