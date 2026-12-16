/**
 * Host-side client for the Galya Convex component.
 *
 *   const galya = new Galya(components.galya, { schema: "fashion" });
 *   // in a mutation (durable, retried, never blocks the write):
 *   await galya.upsertItems(ctx, [{ id: "sku_1", title, text, image_url }]);
 *   await galya.record(ctx, shopperId, { item_id: "sku_1", tag: "viewed" });
 *   // in an action (falls back to your order on any error):
 *   const { ids, source } = await galya.rerank(ctx, { userId, itemIds });
 */
import type { GenericActionCtx, GenericMutationCtx, GenericQueryCtx, GenericDataModel } from "convex/server";
import type { ComponentApi } from "../component/_generated/component.js";
import type { Interaction, Item } from "../core/api.js";

export type { ComponentApi } from "../component/_generated/component.js";
export type { Interaction, Item, Ranked, Schema } from "../core/api.js";
export type { RankResult } from "../component/api.js";
export { GalyaApiError } from "../core/http.js";

type RunQueryCtx = Pick<GenericQueryCtx<GenericDataModel>, "runQuery">;
type RunMutationCtx = Pick<GenericMutationCtx<GenericDataModel>, "runQuery" | "runMutation">;
type RunActionCtx = Pick<GenericActionCtx<GenericDataModel>, "runQuery" | "runMutation" | "runAction">;

export type GalyaOptions = {
  /** Default schema for items, interactions and ranking. Default "fashion". */
  schema?: string;
  /** Ranking timeout before falling back to your order. Default 3000 ms. */
  timeoutMs?: number;
};

export class Galya {
  readonly schema: string;
  constructor(
    public readonly component: ComponentApi,
    private readonly options: GalyaOptions = {},
  ) {
    this.schema = options.schema ?? "fashion";
  }

  /* ---- writes: call from mutations or actions. Queued and sent in the background. ---- */

  /** Upsert catalog items. Safe to call on every product write: unchanged items are not re-read by Galya. */
  async upsertItems(ctx: RunMutationCtx, items: Item | Item[], opts: { schema?: string } = {}): Promise<void> {
    const list = Array.isArray(items) ? items : [items];
    for (let i = 0; i < list.length; i += 500) {
      await ctx.runMutation(this.component.queue.enqueueItems, { schema: opts.schema ?? this.schema, items: list.slice(i, i + 500) });
    }
  }

  async deleteItem(ctx: RunMutationCtx, itemId: string, opts: { schema?: string } = {}): Promise<void> {
    await ctx.runMutation(this.component.queue.enqueueDeleteItem, { schema: opts.schema ?? this.schema, itemId });
  }

  /**
   * Record what a shopper did, in plain language ("viewed", "liked", "added to bag", "bought").
   * Pass `id` when you have a stable event id; otherwise one is generated. Pass `at` for past events.
   * Returns the idempotency ids used.
   */
  async record(ctx: RunMutationCtx, userId: string, interactions: Interaction | Interaction[], opts: { schema?: string } = {}): Promise<string[]> {
    const list = Array.isArray(interactions) ? interactions : [interactions];
    const ids: string[] = [];
    for (let i = 0; i < list.length; i += 500) {
      ids.push(...(await ctx.runMutation(this.component.queue.enqueueInteractions, { userId, schema: opts.schema ?? this.schema, interactions: list.slice(i, i + 500) })));
    }
    return ids;
  }

  /** Erase a shopper, their interactions and taste in Galya (privacy requests). */
  async deleteUser(ctx: RunMutationCtx, userId: string): Promise<void> {
    await ctx.runMutation(this.component.queue.enqueueDeleteUser, { userId });
  }

  async retryFailed(ctx: RunMutationCtx): Promise<number> {
    return ctx.runMutation(this.component.queue.retryFailed, {});
  }

  /** Start sending now (normally automatic). */
  async flush(ctx: RunMutationCtx): Promise<void> {
    await ctx.runMutation(this.component.queue.kick, {});
  }

  /* ---- reads ---- */

  /** Delivery status: queued, sent and failed counts, counters and recent failures. */
  async status(ctx: RunQueryCtx) {
    return ctx.runQuery(this.component.queue.status, {});
  }

  /* ---- ranking: call from actions. Never throws; check `source`. ---- */

  async rerank(ctx: RunActionCtx, a: { userId: string; itemIds: string[]; where?: string; schema?: string; timeoutMs?: number }) {
    return ctx.runAction(this.component.api.rerank, { ...a, schema: a.schema ?? (a.where ? this.schema : undefined), timeoutMs: a.timeoutMs ?? this.options.timeoutMs });
  }

  async recommend(ctx: RunActionCtx, a: { userId: string; limit?: number; where?: string; excludeInteracted?: boolean; schema?: string; timeoutMs?: number }) {
    const filtered = a.where || a.excludeInteracted;
    return ctx.runAction(this.component.api.recommend, { ...a, schema: a.schema ?? (filtered ? this.schema : undefined), timeoutMs: a.timeoutMs ?? this.options.timeoutMs });
  }

  async search(ctx: RunActionCtx, a: { query: string; userId?: string; where?: string; limit?: number; schema?: string; timeoutMs?: number }) {
    return ctx.runAction(this.component.api.search, { ...a, schema: a.schema ?? this.schema, timeoutMs: a.timeoutMs ?? this.options.timeoutMs });
  }

  async taste(ctx: RunActionCtx, userId: string, opts: { schema?: string } = {}) {
    return ctx.runAction(this.component.api.taste, { userId, schema: opts.schema ?? this.schema });
  }

  /** Raw POST /v1/user (record and rank in one call, merge_from). Throws on error. */
  async user(ctx: RunActionCtx, body: Record<string, unknown>) {
    return ctx.runAction(this.component.api.user, { body: { schema: this.schema, ...body } });
  }

  async getItem(ctx: RunActionCtx, id: string, opts: { schema?: string } = {}) {
    return ctx.runAction(this.component.api.getItem, { id, schema: opts.schema ?? this.schema });
  }

  /** Schemas available to the workspace (built-in such as "fashion", plus your own). */
  async schemas(ctx: RunActionCtx) {
    return ctx.runAction(this.component.api.schemas, {});
  }

  async listItems(ctx: RunActionCtx, a: { status?: "pending" | "ready" | "failed"; where?: string; include?: string; cursor?: string; schema?: string } = {}) {
    return ctx.runAction(this.component.api.listItems, { ...a, schema: a.schema ?? this.schema });
  }
}

export default Galya;
