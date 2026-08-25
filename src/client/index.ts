import type {
  GenericActionCtx,
  GenericMutationCtx,
  GenericQueryCtx,
} from "convex/server";
import type { ComponentApi } from "../component/_generated/component.js";
import { shouldSync, type SyncRules } from "../core/rules.js";
import type { GalyaCredentials } from "../core/client.js";

export type { ComponentApi } from "../component/_generated/component.js";
export type { GalyaCredentials } from "../core/client.js";
export {
  createGalyaClient,
  resolveCredentials,
  shouldSync,
  toContentObject,
  type CatalogItem,
  type MappedResult,
  type SyncRules,
} from "../core/index.js";

type QueryCtx = Pick<GenericQueryCtx<any>, "runQuery">;
type MutationCtx = Pick<GenericMutationCtx<any>, "runQuery" | "runMutation" | "scheduler">;
type ActionCtx = Pick<GenericActionCtx<any>, "runQuery" | "runMutation" | "runAction" | "scheduler">;

export type IndexDocumentArgs = {
  tableName: string;
  documentId: string;
  url: string;
  content?: string;
  type?: "text" | "image" | "audio" | "video";
  credentials?: GalyaCredentials;
};

function withHostCredentials(
  credentials?: GalyaCredentials,
): GalyaCredentials | undefined {
  const apiKey = credentials?.apiKey ?? process.env.GALYA_API_KEY;
  const workspaceId = credentials?.workspaceId ?? process.env.GALYA_WORKSPACE_ID;
  const baseUrl = credentials?.baseUrl ?? process.env.GALYA_API_BASE_URL;
  if (!apiKey && !workspaceId && !baseUrl) return credentials;
  return { ...credentials, apiKey, workspaceId, baseUrl };
}

/**
 * Schedule a Galya catalog upsert after a host mutation writes a row.
 * Evaluates optional includeWhen/excludeWhen first (skip silently if the row should not sync).
 */
export async function scheduleIndexDocument(
  ctx: MutationCtx | ActionCtx,
  component: ComponentApi,
  args: IndexDocumentArgs & {
    record?: Record<string, unknown>;
    rules?: SyncRules;
  },
) {
  if (args.record && !shouldSync(args.record, args.rules)) {
    return;
  }
  const { record: _record, rules: _rules, ...payload } = args;
  await ctx.scheduler.runAfter(0, component.galya.indexDocument, {
    ...payload,
    credentials: withHostCredentials(payload.credentials),
  });
}

export async function scheduleDeleteDocument(
  ctx: MutationCtx | ActionCtx,
  component: ComponentApi,
  args: {
    tableName: string;
    documentId: string;
    galyaEntityId?: string;
    credentials?: GalyaCredentials;
  },
) {
  await ctx.scheduler.runAfter(0, component.galya.deleteDocument, {
    ...args,
    credentials: withHostCredentials(args.credentials),
  });
}

export async function getSyncedDocument(
  ctx: QueryCtx | MutationCtx | ActionCtx,
  component: ComponentApi,
  args: { tableName: string; documentId: string },
) {
  return await ctx.runQuery(component.mapping.get, args);
}

export async function runSearch(
  ctx: ActionCtx,
  component: ComponentApi,
  args: {
    userId?: string;
    query: string;
    inTermsOfEntityType?: "content" | "place" | "brand" | "user" | "website" | "file";
    credentials?: GalyaCredentials;
  },
) {
  return await ctx.runAction(component.galya.search, {
    ...args,
    credentials: withHostCredentials(args.credentials),
  });
}

export async function runRerank(
  ctx: ActionCtx,
  component: ComponentApi,
  args: {
    userId?: string;
    inTermsOfEntityType?: "content" | "place" | "brand" | "user" | "website" | "file";
    tableName?: string;
    documentIds?: string[];
    candidates?: Array<{
      url: string;
      type?: "text" | "image" | "audio" | "video";
      content?: string;
      documentId?: string;
      galyaEntityId?: string;
    }>;
    credentials?: GalyaCredentials;
  },
) {
  return await ctx.runAction(component.galya.rerank, {
    ...args,
    credentials: withHostCredentials(args.credentials),
  });
}

export async function runAsk(
  ctx: ActionCtx,
  component: ComponentApi,
  args: {
    userId?: string;
    query: string;
    inTermsOfEntityType?: "content" | "place" | "brand" | "user" | "website" | "file";
    credentials?: GalyaCredentials;
  },
) {
  return await ctx.runAction(component.galya.ask, {
    ...args,
    credentials: withHostCredentials(args.credentials),
  });
}

export async function runExplain(
  ctx: ActionCtx,
  component: ComponentApi,
  args: {
    userId?: string;
    query: string;
    inTermsOfEntityType?: "content" | "place" | "brand" | "user" | "website" | "file";
    domain?: "discovery" | "design" | "decisions" | "data";
    task?: "coding-agent" | "commerce-agent" | "design-agent" | "insight-agent";
    credentials?: GalyaCredentials;
  },
) {
  return await ctx.runAction(component.galya.explain, {
    ...args,
    credentials: withHostCredentials(args.credentials),
  });
}

export async function runEnsureUser(
  ctx: ActionCtx,
  component: ComponentApi,
  args: {
    userId?: string;
    name?: string;
    credentials?: GalyaCredentials;
  } = {},
) {
  return await ctx.runAction(component.galya.ensureUser, {
    ...args,
    credentials: withHostCredentials(args.credentials),
  });
}

export async function runLink(
  ctx: ActionCtx,
  component: ComponentApi,
  args: {
    userId?: string;
    userName?: string;
    tableName?: string;
    documentId?: string;
    url?: string;
    content?: string;
    type?: "text" | "image" | "audio" | "video";
    contentEntityId?: string;
    rel?: "about" | "authored_by" | "member_of" | "references";
    weight?: number;
    credentials?: GalyaCredentials;
  },
) {
  return await ctx.runAction(component.galya.link, {
    ...args,
    credentials: withHostCredentials(args.credentials),
  });
}

export async function runBackfillPage(
  ctx: ActionCtx,
  component: ComponentApi,
  args: {
    items: Array<{
      tableName: string;
      documentId: string;
      url: string;
      content?: string;
      type?: "text" | "image" | "audio" | "video";
      galyaEntityId?: string;
    }>;
    credentials?: GalyaCredentials;
  },
) {
  return await ctx.runAction(component.galya.backfillPage, {
    ...args,
    credentials: withHostCredentials(args.credentials),
  });
}
