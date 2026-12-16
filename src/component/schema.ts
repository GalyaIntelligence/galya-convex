import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const deliveryState = v.union(v.literal("queued"), v.literal("sending"), v.literal("sent"), v.literal("failed"));

export default defineSchema({
  /** One row per (schema, item): the latest version to send. Kept after sending as the sync status. */
  items: defineTable({
    schema: v.string(),
    itemId: v.string(),
    op: v.union(v.literal("upsert"), v.literal("delete")),
    item: v.any(),
    state: deliveryState,
    /** Changed while a send was in flight: send again after it finishes. */
    requeue: v.optional(v.boolean()),
    attempts: v.number(),
    nextAttemptAt: v.number(),
    claimedAt: v.optional(v.number()),
    updatedAt: v.number(),
    /** Galya's readout status after the last send: pending, ready or failed. */
    galyaStatus: v.optional(v.string()),
    lastError: v.optional(v.string()),
  })
    .index("by_item", ["schema", "itemId"])
    .index("by_state", ["state", "nextAttemptAt"]),

  /** Interactions (and user erasures) waiting to be sent. Deleted once Galya accepts them. */
  events: defineTable({
    kind: v.union(v.literal("interaction"), v.literal("delete_user")),
    userId: v.string(),
    schema: v.string(),
    interaction: v.optional(v.any()),
    state: deliveryState,
    attempts: v.number(),
    nextAttemptAt: v.number(),
    claimedAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
  })
    .index("by_state", ["state", "nextAttemptAt"])
    .index("by_user", ["userId"]),

  /** Delivery counters for status(). */
  counters: defineTable({ key: v.string(), value: v.number() }).index("by_key", ["key"]),

  /** Singleton: whether a flush is scheduled or running. */
  runner: defineTable({ active: v.boolean(), since: v.number() }),
});
