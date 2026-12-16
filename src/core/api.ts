/**
 * Typed wrappers for the Galya API endpoints this package uses.
 * Reference: https://galya.io/docs (items, users, recommend, rerank, search).
 */
import type { GalyaHttp } from "./http.js";

export type Schema = string | Record<string, unknown>;

export type Item = {
  /** Your id. Letters, digits and `_ . : -`, up to 128 characters. */
  id: string;
  title?: string;
  /** Description or listing text the model reads. */
  text?: string;
  /** Primary image the model reads (https or data URI). */
  image_url?: string;
  /** Your fields, filterable with `metadata.<key>`. Set `product_id` to group variants. */
  metadata?: Record<string, unknown>;
  /** Supply a readout yourself and skip the model. */
  readout?: Record<string, unknown>;
};

export type ItemStatus = "pending" | "ready" | "failed";

export type Interaction = {
  item_id: string;
  /** Plain language: "viewed", "liked", "added to bag", "bought", "skipped", ... */
  tag: string;
  /** Idempotency key. Always send one. */
  id?: string;
  /** ISO 8601. Defaults to when Galya receives it. */
  at?: string;
  dwell_ms?: number;
  context?: Record<string, unknown>;
};

export type InteractionStatus = "recorded" | "duplicate" | "item_pending" | "item_unknown";

export type Rank = {
  item_ids?: string[];
  query?: string;
  where?: string;
  limit?: number;
  exclude_interacted?: boolean;
};

/** One ranked result, normalized across endpoints. */
export type Ranked = {
  id: string;
  score: number;
  /** Display-ready explanation, when the endpoint gives one. */
  reason?: string;
  reasons?: { field: string; option: string; lift: number }[];
  item?: Record<string, unknown>;
};

export type UserResponse = {
  user_id: string;
  schema_id: string;
  interactions?: { id?: string; item_id: string; tag: string; read_as?: string; status: InteractionStatus; error?: string }[];
  ranked?: { item_id: string; score: number; reasons?: Ranked["reasons"]; item?: Record<string, unknown> }[];
  not_ranked?: unknown;
  taste?: { summary?: string; evidence?: number; fields?: unknown[] };
  meta?: { state_source?: string; latency_ms?: number };
};

export function upsertItems(http: GalyaHttp, args: { schema: Schema; items: Item[]; overwrite?: boolean }) {
  return http.request<{ schema_id: string; items: { id: string; status: ItemStatus; error?: string }[] }>("POST", "/v1/item", {
    body: { schema: args.schema, items: args.items, ...(args.overwrite ? { overwrite: true } : {}) },
  });
}

export function getItem(http: GalyaHttp, args: { id: string; schema?: string }) {
  return http.request<Record<string, unknown>>("GET", `/v1/item/${encodeURIComponent(args.id)}`, { query: { schema: args.schema } });
}

export function listItems(
  http: GalyaHttp,
  args: { schema?: string; status?: ItemStatus; where?: string; include?: string; cursor?: string; limit?: number },
) {
  return http.request<{ items: Record<string, unknown>[]; next_cursor?: string | null }>("GET", "/v1/item", { query: args });
}

export function deleteItem(http: GalyaHttp, id: string) {
  return http.request<unknown>("DELETE", `/v1/item/${encodeURIComponent(id)}`);
}

/** POST /v1/user: record interactions, rank, and/or read taste in one call. */
export function user(
  http: GalyaHttp,
  args: { user_id: string; schema: Schema; interactions?: Interaction[]; rank?: Rank; include?: string[]; merge_from?: string[] },
  timeoutMs?: number,
) {
  return http.request<UserResponse>("POST", "/v1/user", { body: args, timeoutMs });
}

export function getUser(http: GalyaHttp, args: { userId: string; schema: string; include?: string }) {
  return http.request<Record<string, unknown>>("GET", `/v1/user/${encodeURIComponent(args.userId)}`, {
    query: { schema: args.schema, include: args.include },
  });
}

export function deleteUser(http: GalyaHttp, userId: string) {
  return http.request<unknown>("DELETE", `/v1/user/${encodeURIComponent(userId)}`);
}

type EntityResult = { entity_id: string; score: number; reason?: string; contributions?: Ranked["reasons"]; name?: string; metadata?: unknown };

export async function recommend(http: GalyaHttp, args: { user_id: string; limit?: number; include?: string[] }, timeoutMs?: number) {
  const r = await http.request<{ results: EntityResult[]; meta?: { state_source?: string } }>("POST", "/v1/recommend", { body: args, timeoutMs });
  return { ranked: (r.results ?? []).map(fromEntity), stateSource: r.meta?.state_source };
}

export async function rerank(http: GalyaHttp, args: { user_id: string; candidate_ids: string[]; include?: string[] }, timeoutMs?: number) {
  const r = await http.request<{ results: EntityResult[]; meta?: { state_source?: string } }>("POST", "/v1/rerank", { body: args, timeoutMs });
  return { ranked: (r.results ?? []).map(fromEntity), stateSource: r.meta?.state_source };
}

export async function search(
  http: GalyaHttp,
  args: { query: string; user_id?: string; schema?: Schema; where?: string; limit?: number; include?: string[] },
  timeoutMs?: number,
) {
  const r = await http.request<{ ranked?: UserResponse["ranked"]; meta?: { state_source?: string } }>("POST", "/v1/search", { body: args, timeoutMs });
  return { ranked: (r.ranked ?? []).map(fromRanked), stateSource: r.meta?.state_source };
}

export function listSchemas(http: GalyaHttp) {
  return http.request<unknown>("GET", "/v1/schemas");
}

function fromEntity(r: EntityResult): Ranked {
  return {
    id: r.entity_id,
    score: r.score,
    ...(r.reason ? { reason: r.reason } : {}),
    ...(r.contributions?.length ? { reasons: r.contributions } : {}),
    ...(r.metadata || r.name ? { item: { name: r.name, metadata: r.metadata } } : {}),
  };
}

export function fromRanked(r: NonNullable<UserResponse["ranked"]>[number]): Ranked {
  return { id: r.item_id, score: r.score, ...(r.reasons?.length ? { reasons: r.reasons } : {}), ...(r.item ? { item: r.item } : {}) };
}
