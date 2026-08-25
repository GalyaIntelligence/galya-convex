import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  syncedDocuments: defineTable({
    tableName: v.string(),
    documentId: v.string(),
    url: v.string(),
    galyaEntityId: v.string(),
    contentType: v.union(
      v.literal("text"),
      v.literal("image"),
      v.literal("audio"),
      v.literal("video"),
    ),
    updatedAt: v.number(),
  })
    .index("by_table_document", ["tableName", "documentId"])
    .index("by_galya_entity", ["galyaEntityId"]),
});
