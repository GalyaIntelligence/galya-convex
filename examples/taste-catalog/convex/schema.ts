import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  products: defineTable({
    title: v.string(),
    url: v.string(),
    description: v.optional(v.string()),
    isPublished: v.boolean(),
  }),
});
