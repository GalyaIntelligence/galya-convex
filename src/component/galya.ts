import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import { action, internalAction, env, type ActionCtx } from "./_generated/server.js";
import {
  askTaste,
  attachDocumentIds,
  batchJobFailed,
  batchJobResults,
  createGalyaClient,
  deleteContent,
  ensureUser as ensureGalyaUser,
  explainTaste,
  getBatchJob,
  indexContent,
  linkTaste,
  rerankTaste,
  searchTaste,
  submitBatch,
  type CatalogItem,
} from "../core/index.js";
import type { ContentType, Domain, EntityType, Task } from "@galya/agents";

type SyncedRow = {
  tableName: string;
  documentId: string;
  url: string;
  galyaEntityId: string;
  contentType: ContentType;
};

function asSyncedRows(value: unknown): SyncedRow[] {
  return Array.isArray(value) ? (value as SyncedRow[]) : [];
}

function asSyncedRow(value: unknown): SyncedRow | null {
  return value && typeof value === "object" ? (value as SyncedRow) : null;
}

const contentType = v.union(
  v.literal("text"),
  v.literal("image"),
  v.literal("audio"),
  v.literal("video"),
);

const entityType = v.union(
  v.literal("content"),
  v.literal("place"),
  v.literal("brand"),
  v.literal("user"),
  v.literal("website"),
  v.literal("file"),
);

const credentials = v.optional(
  v.object({
    apiKey: v.optional(v.string()),
    workspaceId: v.optional(v.string()),
    baseUrl: v.optional(v.string()),
  }),
);

function clientFrom(credentials?: {
  apiKey?: string;
  workspaceId?: string;
  baseUrl?: string;
}) {
  return createGalyaClient({
    apiKey: credentials?.apiKey ?? env.GALYA_API_KEY,
    workspaceId: credentials?.workspaceId ?? env.GALYA_WORKSPACE_ID,
    baseUrl: credentials?.baseUrl ?? env.GALYA_API_BASE_URL,
  });
}

const POLL_MS = 2_000;
const MAX_POLL_ATTEMPTS = 60;

async function resolveUserId(
  ctx: { auth: { getUserIdentity: () => Promise<{ subject: string } | null> } },
  explicit?: string,
): Promise<string> {
  if (explicit?.trim()) return explicit.trim();
  const identity = await ctx.auth.getUserIdentity();
  if (!identity?.subject) {
    throw new Error("userId is required — pass userId or authenticate the Convex user");
  }
  return identity.subject;
}

export const indexDocument = action({
  args: {
    tableName: v.string(),
    documentId: v.string(),
    url: v.string(),
    content: v.optional(v.string()),
    type: v.optional(contentType),
    credentials,
  },
  handler: async (ctx, args) => {
    const existing = asSyncedRow(
      await ctx.runQuery(internal.mapping.getByTableAndId, {
        tableName: args.tableName,
        documentId: args.documentId,
      }),
    );
    const type: ContentType = args.type ?? "text";
    const client = clientFrom(args.credentials);
    const indexed = await indexContent(client, {
      url: args.url,
      type,
      content: args.content,
      contentId: args.documentId,
      galyaEntityId: existing?.galyaEntityId,
    });
    await ctx.runMutation(internal.mapping.upsert, {
      tableName: args.tableName,
      documentId: args.documentId,
      url: args.url,
      galyaEntityId: indexed.galyaEntityId,
      contentType: type,
    });
    return {
      tableName: args.tableName,
      documentId: args.documentId,
      galyaEntityId: indexed.galyaEntityId,
      created: indexed.created ?? false,
    };
  },
});

export const deleteDocument = action({
  args: {
    tableName: v.string(),
    documentId: v.string(),
    galyaEntityId: v.optional(v.string()),
    credentials,
  },
  handler: async (ctx, args) => {
    const existing = asSyncedRow(
      await ctx.runQuery(internal.mapping.getByTableAndId, {
        tableName: args.tableName,
        documentId: args.documentId,
      }),
    );
    const galyaEntityId = args.galyaEntityId ?? existing?.galyaEntityId;
    if (!galyaEntityId) {
      return { deleted: false };
    }
    const client = clientFrom(args.credentials);
    await deleteContent(client, galyaEntityId);
    await ctx.runMutation(internal.mapping.remove, {
      tableName: args.tableName,
      documentId: args.documentId,
    });
    return { deleted: true, galyaEntityId };
  },
});

const backfillItem = v.object({
  tableName: v.string(),
  documentId: v.string(),
  url: v.string(),
  content: v.optional(v.string()),
  type: v.optional(contentType),
  galyaEntityId: v.optional(v.string()),
});

async function persistBatchResults(
  ctx: Pick<ActionCtx, "runMutation">,
  items: Array<{
    tableName: string;
    documentId: string;
    url: string;
    type?: ContentType;
    galyaEntityId?: string;
  }>,
  results: Array<{ entity_id: string }>,
) {
  const mappings = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const galyaEntityId = results[i]?.entity_id ?? item.galyaEntityId;
    if (!galyaEntityId) continue;
    const contentTypeValue: ContentType = item.type ?? "text";
    await ctx.runMutation(internal.mapping.upsert, {
      tableName: item.tableName,
      documentId: item.documentId,
      url: item.url,
      galyaEntityId,
      contentType: contentTypeValue,
    });
    mappings.push({
      tableName: item.tableName,
      documentId: item.documentId,
      galyaEntityId,
    });
  }
  return mappings;
}

export const backfillPage = action({
  args: {
    items: v.array(backfillItem),
    credentials,
  },
  handler: async (ctx, args) => {
    if (args.items.length === 0) {
      return { status: "complete" as const, mappings: [] };
    }
    const resolved: CatalogItem[] = [];
    for (const item of args.items) {
      const existing = item.galyaEntityId
        ? { galyaEntityId: item.galyaEntityId }
        : asSyncedRow(
            await ctx.runQuery(internal.mapping.getByTableAndId, {
              tableName: item.tableName,
              documentId: item.documentId,
            }),
          );
      resolved.push({
        url: item.url,
        type: item.type,
        content: item.content,
        contentId: item.documentId,
        galyaEntityId: existing?.galyaEntityId,
      });
    }
    const client = clientFrom(args.credentials);
    const submitted = await submitBatch(client, resolved);
    if (submitted.status === "complete") {
      const mappings = await persistBatchResults(ctx, args.items, submitted.results);
      return { status: "complete" as const, mappings };
    }
    await ctx.scheduler.runAfter(POLL_MS, internal.galya.pollBatchJob, {
      jobId: submitted.jobId,
      items: args.items,
      attempt: 0,
      credentials: args.credentials,
    });
    return { status: "submitted" as const, jobId: submitted.jobId };
  },
});

export const pollBatchJob = internalAction({
  args: {
    jobId: v.string(),
    items: v.array(backfillItem),
    attempt: v.number(),
    credentials,
  },
  handler: async (ctx, args) => {
    const client = clientFrom(args.credentials);
    const job = await getBatchJob(client, args.jobId);
    if (batchJobFailed(job)) {
      throw new Error(`Galya batch job ${args.jobId} failed: ${String(job.status)}`);
    }
    const results = batchJobResults(job);
    if (results) {
      const mappings = await persistBatchResults(ctx, args.items, results);
      return { status: "complete" as const, mappings };
    }
    if (args.attempt + 1 >= MAX_POLL_ATTEMPTS) {
      throw new Error(`Galya batch job ${args.jobId} timed out after ${MAX_POLL_ATTEMPTS} polls`);
    }
    await ctx.scheduler.runAfter(POLL_MS, internal.galya.pollBatchJob, {
      jobId: args.jobId,
      items: args.items,
      attempt: args.attempt + 1,
      credentials: args.credentials,
    });
    return { status: "pending" as const, jobId: args.jobId, attempt: args.attempt + 1 };
  },
});

export const ensureUser = action({
  args: {
    userId: v.optional(v.string()),
    name: v.optional(v.string()),
    credentials,
  },
  handler: async (ctx, args) => {
    const userId = await resolveUserId(ctx, args.userId);
    const client = clientFrom(args.credentials);
    return ensureGalyaUser(client, { userId, name: args.name });
  },
});

export const link = action({
  args: {
    userId: v.optional(v.string()),
    userName: v.optional(v.string()),
    tableName: v.optional(v.string()),
    documentId: v.optional(v.string()),
    url: v.optional(v.string()),
    content: v.optional(v.string()),
    type: v.optional(contentType),
    contentEntityId: v.optional(v.string()),
    rel: v.optional(
      v.union(
        v.literal("about"),
        v.literal("authored_by"),
        v.literal("member_of"),
        v.literal("references"),
      ),
    ),
    weight: v.optional(v.number()),
    credentials,
  },
  handler: async (ctx, args) => {
    const userId = await resolveUserId(ctx, args.userId);
    const client = clientFrom(args.credentials);
    await ensureGalyaUser(client, { userId, name: args.userName });

    let contentEntityId = args.contentEntityId;
    if (!contentEntityId && args.tableName && args.documentId) {
      const existing = asSyncedRow(
        await ctx.runQuery(internal.mapping.getByTableAndId, {
          tableName: args.tableName,
          documentId: args.documentId,
        }),
      );
      contentEntityId = existing?.galyaEntityId;
      if (!contentEntityId) {
        if (!args.url) {
          throw new Error("link: document is not indexed yet — pass url (and content) or indexDocument first");
        }
        const type: ContentType = args.type ?? existing?.contentType ?? "text";
        const indexed = await indexContent(client, {
          url: args.url,
          type,
          content: args.content,
          contentId: args.documentId,
        });
        contentEntityId = indexed.galyaEntityId;
        await ctx.runMutation(internal.mapping.upsert, {
          tableName: args.tableName,
          documentId: args.documentId,
          url: args.url,
          galyaEntityId: contentEntityId,
          contentType: type,
        });
      }
    }
    if (!contentEntityId) {
      throw new Error("link: pass contentEntityId or tableName+documentId");
    }
    const linked = await linkTaste(client, {
      userId,
      contentEntityId,
      rel: args.rel,
      weight: args.weight,
    });
    return { ...linked, userId, contentEntityId };
  },
});

export const search = action({
  args: {
    userId: v.optional(v.string()),
    inTermsOfEntityType: v.optional(entityType),
    query: v.string(),
    credentials,
  },
  handler: async (ctx, args) => {
    const relativeToEntityId = await resolveUserId(ctx, args.userId);
    const client = clientFrom(args.credentials);
    const { results } = await searchTaste(client, {
      relativeToEntityId,
      inTermsOfEntityType: args.inTermsOfEntityType as EntityType | undefined,
      query: args.query,
    });
    const galyaIds = results.map((r) => r.id);
    const rows = asSyncedRows(
      await ctx.runQuery(internal.mapping.listByGalyaIds, {
        galyaEntityIds: galyaIds,
      }),
    );
    const byGalyaId = new Map(rows.map((row) => [row.galyaEntityId, row.documentId]));
    const byUrl = new Map(rows.map((row) => [row.url, row.documentId]));
    return {
      results: attachDocumentIds(results, { byGalyaId, byUrl }),
    };
  },
});

export const rerank = action({
  args: {
    userId: v.optional(v.string()),
    inTermsOfEntityType: v.optional(entityType),
    tableName: v.optional(v.string()),
    documentIds: v.optional(v.array(v.string())),
    candidates: v.optional(
      v.array(
        v.object({
          url: v.string(),
          type: v.optional(contentType),
          content: v.optional(v.string()),
          documentId: v.optional(v.string()),
          galyaEntityId: v.optional(v.string()),
        }),
      ),
    ),
    credentials,
  },
  handler: async (ctx, args) => {
    const relativeToEntityId = await resolveUserId(ctx, args.userId);
    const candidates = [...(args.candidates ?? [])];
    if (args.tableName && args.documentIds?.length) {
      const rows = asSyncedRows(
        await ctx.runQuery(internal.mapping.listByTableAndIds, {
          tableName: args.tableName,
          documentIds: args.documentIds,
        }),
      );
      const byId = new Map(rows.map((row) => [row.documentId, row]));
      for (const documentId of args.documentIds) {
        const row = byId.get(documentId);
        if (!row) continue;
        if (candidates.some((c) => c.documentId === documentId || c.url === row.url)) continue;
        candidates.push({
          url: row.url,
          type: row.contentType,
          documentId,
          galyaEntityId: row.galyaEntityId,
        });
      }
    }
    if (candidates.length === 0) {
      throw new Error("rerank: pass candidates and/or tableName+documentIds");
    }
    const client = clientFrom(args.credentials);
    const { results } = await rerankTaste(client, {
      relativeToEntityId,
      inTermsOfEntityType: args.inTermsOfEntityType as EntityType | undefined,
      candidates: candidates.map((c) => ({
        url: c.url,
        type: c.type,
        content: c.content,
        contentId: c.documentId,
        galyaEntityId: c.galyaEntityId,
        documentId: c.documentId,
        ref: c.documentId,
      })),
    });
    const byRef = new Map(
      candidates
        .filter((c) => c.documentId)
        .map((c) => [c.documentId!, c.documentId!]),
    );
    const byUrl = new Map(
      candidates.filter((c) => c.documentId).map((c) => [c.url, c.documentId!]),
    );
    return {
      results: attachDocumentIds(results, { byRef, byUrl }),
    };
  },
});

export const ask = action({
  args: {
    userId: v.optional(v.string()),
    inTermsOfEntityType: v.optional(entityType),
    query: v.string(),
    credentials,
  },
  handler: async (ctx, args) => {
    const relativeToEntityId = await resolveUserId(ctx, args.userId);
    const client = clientFrom(args.credentials);
    return askTaste(client, {
      relativeToEntityId,
      inTermsOfEntityType: args.inTermsOfEntityType as EntityType | undefined,
      query: args.query,
    });
  },
});

export const explain = action({
  args: {
    userId: v.optional(v.string()),
    inTermsOfEntityType: v.optional(entityType),
    query: v.string(),
    domain: v.optional(
      v.union(
        v.literal("discovery"),
        v.literal("design"),
        v.literal("decisions"),
        v.literal("data"),
      ),
    ),
    task: v.optional(
      v.union(
        v.literal("coding-agent"),
        v.literal("commerce-agent"),
        v.literal("design-agent"),
        v.literal("insight-agent"),
      ),
    ),
    credentials,
  },
  handler: async (ctx, args) => {
    const relativeToEntityId = await resolveUserId(ctx, args.userId);
    const client = clientFrom(args.credentials);
    return explainTaste(client, {
      relativeToEntityId,
      inTermsOfEntityType: args.inTermsOfEntityType as EntityType | undefined,
      query: args.query,
      domain: args.domain as Domain | undefined,
      task: args.task as Task | undefined,
    });
  },
});
