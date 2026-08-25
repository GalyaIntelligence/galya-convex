import { v } from "convex/values";
import { internalMutation, internalQuery, query } from "./_generated/server.js";

const contentType = v.union(
  v.literal("text"),
  v.literal("image"),
  v.literal("audio"),
  v.literal("video"),
);

export const getByTableAndId = internalQuery({
  args: { tableName: v.string(), documentId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("syncedDocuments")
      .withIndex("by_table_document", (q) =>
        q.eq("tableName", args.tableName).eq("documentId", args.documentId),
      )
      .unique();
  },
});

export const getByGalyaId = internalQuery({
  args: { galyaEntityId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("syncedDocuments")
      .withIndex("by_galya_entity", (q) => q.eq("galyaEntityId", args.galyaEntityId))
      .unique();
  },
});

export const listByGalyaIds = internalQuery({
  args: { galyaEntityIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const out = [];
    for (const galyaEntityId of args.galyaEntityIds) {
      const row = await ctx.db
        .query("syncedDocuments")
        .withIndex("by_galya_entity", (q) => q.eq("galyaEntityId", galyaEntityId))
        .unique();
      if (row) out.push(row);
    }
    return out;
  },
});

export const listByTableAndIds = internalQuery({
  args: {
    tableName: v.string(),
    documentIds: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const out = [];
    for (const documentId of args.documentIds) {
      const row = await ctx.db
        .query("syncedDocuments")
        .withIndex("by_table_document", (q) =>
          q.eq("tableName", args.tableName).eq("documentId", documentId),
        )
        .unique();
      if (row) out.push(row);
    }
    return out;
  },
});

export const upsert = internalMutation({
  args: {
    tableName: v.string(),
    documentId: v.string(),
    url: v.string(),
    galyaEntityId: v.string(),
    contentType,
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("syncedDocuments")
      .withIndex("by_table_document", (q) =>
        q.eq("tableName", args.tableName).eq("documentId", args.documentId),
      )
      .unique();
    const doc = {
      tableName: args.tableName,
      documentId: args.documentId,
      url: args.url,
      galyaEntityId: args.galyaEntityId,
      contentType: args.contentType,
      updatedAt: Date.now(),
    };
    if (existing) {
      await ctx.db.patch(existing._id, doc);
      return existing._id;
    }
    return await ctx.db.insert("syncedDocuments", doc);
  },
});

export const remove = internalMutation({
  args: { tableName: v.string(), documentId: v.string() },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("syncedDocuments")
      .withIndex("by_table_document", (q) =>
        q.eq("tableName", args.tableName).eq("documentId", args.documentId),
      )
      .unique();
    if (!existing) return false;
    await ctx.db.delete(existing._id);
    return true;
  },
});

/** Host-facing inspect: look up the Galya id for a Convex document. */
export const get = query({
  args: { tableName: v.string(), documentId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("syncedDocuments")
      .withIndex("by_table_document", (q) =>
        q.eq("tableName", args.tableName).eq("documentId", args.documentId),
      )
      .unique();
  },
});
