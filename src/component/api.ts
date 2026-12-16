/**
 * Synchronous calls for ranking and reads. Ranking never throws: on any error or
 * timeout it returns `source: "fallback"` so the host can render its own order.
 */
import { v } from "convex/values";
import { action, env } from "./_generated/server.js";
import { GalyaApiError, GalyaHttp } from "../core/http.js";
import * as api from "../core/api.js";
import type { Ranked } from "../core/api.js";

function http(timeoutMs?: number) {
  return new GalyaHttp({ apiKey: env.GALYA_API_KEY, workspaceId: env.GALYA_WORKSPACE_ID, baseUrl: env.GALYA_API_BASE_URL, timeoutMs });
}

export type RankResult = {
  /** Item ids in display order. On fallback: the candidates in the order given (rerank) or empty. */
  ids: string[];
  ranked: Ranked[];
  source: "galya" | "fallback";
  /** Where Galya's taste came from: model, cache, pooled or cold_start (no history yet). */
  stateSource?: string;
  error?: string;
};

const describe = (e: unknown) => (e instanceof GalyaApiError ? `${e.status || ""} ${e.code ?? ""} ${e.message}`.trim() : String(e));
const DEFAULT_TIMEOUT = 3_000;

export const rerank = action({
  args: { userId: v.string(), itemIds: v.array(v.string()), schema: v.optional(v.string()), where: v.optional(v.string()), timeoutMs: v.optional(v.number()) },
  handler: async (_ctx, a): Promise<RankResult> => {
    if (a.itemIds.length < 2) return { ids: a.itemIds, ranked: [], source: "fallback", error: "fewer than 2 candidates" };
    try {
      const c = http(a.timeoutMs ?? DEFAULT_TIMEOUT);
      let ranked: Ranked[];
      let stateSource: string | undefined;
      if (a.schema || a.where || a.itemIds.length > 1000) {
        // POST /v1/user with rank.item_ids supports a schema and a where filter.
        const r = await api.user(c, { user_id: a.userId, schema: a.schema ?? "fashion", rank: { item_ids: a.itemIds.slice(0, 1000), where: a.where, limit: Math.min(a.itemIds.length, 1000) } });
        ranked = (r.ranked ?? []).map(api.fromRanked);
        stateSource = r.meta?.state_source;
      } else {
        ({ ranked, stateSource } = await api.rerank(c, { user_id: a.userId, candidate_ids: a.itemIds }));
      }
      // Never lose a candidate: anything Galya did not return keeps the host's order after it.
      const seen = new Set(ranked.map((r) => r.id));
      return { ids: [...ranked.map((r) => r.id), ...a.itemIds.filter((id) => !seen.has(id))], ranked, source: "galya", stateSource };
    } catch (e) {
      return { ids: a.itemIds, ranked: [], source: "fallback", error: describe(e) };
    }
  },
});

export const recommend = action({
  args: {
    userId: v.string(),
    limit: v.optional(v.number()),
    schema: v.optional(v.string()),
    where: v.optional(v.string()),
    excludeInteracted: v.optional(v.boolean()),
    timeoutMs: v.optional(v.number()),
  },
  handler: async (_ctx, a): Promise<RankResult> => {
    try {
      const c = http(a.timeoutMs ?? DEFAULT_TIMEOUT);
      if (a.schema || a.where || a.excludeInteracted) {
        const r = await api.user(c, { user_id: a.userId, schema: a.schema ?? "fashion", rank: { limit: a.limit ?? 20, where: a.where, exclude_interacted: a.excludeInteracted } });
        const ranked = (r.ranked ?? []).map(api.fromRanked);
        return { ids: ranked.map((x) => x.id), ranked, source: "galya", stateSource: r.meta?.state_source };
      }
      const { ranked, stateSource } = await api.recommend(c, { user_id: a.userId, limit: a.limit ?? 20 });
      return { ids: ranked.map((x) => x.id), ranked, source: "galya", stateSource };
    } catch (e) {
      return { ids: [], ranked: [], source: "fallback", error: describe(e) };
    }
  },
});

export const search = action({
  args: { query: v.string(), userId: v.optional(v.string()), schema: v.optional(v.string()), where: v.optional(v.string()), limit: v.optional(v.number()), timeoutMs: v.optional(v.number()) },
  handler: async (_ctx, a): Promise<RankResult> => {
    try {
      const { ranked, stateSource } = await api.search(http(a.timeoutMs ?? DEFAULT_TIMEOUT), {
        query: a.query,
        user_id: a.userId,
        schema: a.schema,
        where: a.where,
        limit: a.limit ?? 20,
      });
      return { ids: ranked.map((x) => x.id), ranked, source: "galya", stateSource };
    } catch (e) {
      return { ids: [], ranked: [], source: "fallback", error: describe(e) };
    }
  },
});

/** The shopper's taste through a schema: per field the options they lean toward, plus a one-line summary. */
export const taste = action({
  args: { userId: v.string(), schema: v.optional(v.string()) },
  handler: async (_ctx, a) => {
    const r = await api.user(http(), { user_id: a.userId, schema: a.schema ?? "fashion", include: ["taste"] });
    return { taste: r.taste ?? null, stateSource: r.meta?.state_source };
  },
});

/** Raw POST /v1/user for anything the helpers do not cover (merge_from, record and rank in one call). Throws on error. */
export const user = action({
  args: { body: v.any() },
  handler: async (_ctx, { body }) => api.user(http(), body),
});

export const getItem = action({
  args: { id: v.string(), schema: v.optional(v.string()) },
  handler: async (_ctx, a) => api.getItem(http(), a),
});

export const listItems = action({
  args: {
    schema: v.optional(v.string()),
    status: v.optional(v.union(v.literal("pending"), v.literal("ready"), v.literal("failed"))),
    where: v.optional(v.string()),
    include: v.optional(v.string()),
    cursor: v.optional(v.string()),
  },
  handler: async (_ctx, a) => api.listItems(http(), a),
});

export const schemas = action({ args: {}, handler: async () => api.listSchemas(http()) });
