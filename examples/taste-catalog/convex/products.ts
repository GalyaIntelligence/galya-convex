import { v } from "convex/values";
import { mutation } from "./_generated/server";
import { components } from "./_generated/api";
import { scheduleDeleteDocument, scheduleIndexDocument } from "@galya/convex";

export const upsertProduct = mutation({
  args: {
    title: v.string(),
    url: v.string(),
    description: v.optional(v.string()),
    isPublished: v.boolean(),
  },
  handler: async (ctx, args) => {
    const id = await ctx.db.insert("products", args);
    await scheduleIndexDocument(ctx, components.galya, {
      tableName: "products",
      documentId: id,
      url: args.url,
      content: [args.title, args.description].filter(Boolean).join(". "),
      type: "text",
      record: args,
      rules: { includeWhen: { isPublished: true } },
    });
    return id;
  },
});

export const removeProduct = mutation({
  args: { id: v.id("products") },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id);
    await ctx.db.delete(id);
    if (row) {
      await scheduleDeleteDocument(ctx, components.galya, {
        tableName: "products",
        documentId: id,
      });
    }
  },
});
