import { v } from "convex/values";
import { action } from "./_generated/server";
import { components } from "./_generated/api";
import { runAsk, runExplain, runLink, runRerank, runSearch } from "@galya/convex";

async function userId(ctx: { auth: { getUserIdentity: () => Promise<{ subject: string } | null> } }) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new Error("Unauthenticated");
  return identity.subject;
}

export const searchForMe = action({
  args: { query: v.string() },
  handler: async (ctx, { query }) => {
    return runSearch(ctx, components.galya, { userId: await userId(ctx), query });
  },
});

export const rerankFeed = action({
  args: {
    candidates: v.array(
      v.object({
        url: v.string(),
        documentId: v.string(),
        title: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, { candidates }) => {
    return runRerank(ctx, components.galya, {
      userId: await userId(ctx),
      candidates: candidates.map((c) => ({
        url: c.url,
        type: "text" as const,
        content: c.title,
        documentId: c.documentId,
      })),
    });
  },
});

export const askForMe = action({
  args: { query: v.string() },
  handler: async (ctx, { query }) => {
    return runAsk(ctx, components.galya, { userId: await userId(ctx), query });
  },
});

export const explainForMe = action({
  args: { query: v.string() },
  handler: async (ctx, { query }) => {
    return runExplain(ctx, components.galya, {
      userId: await userId(ctx),
      query,
      domain: "discovery",
      task: "commerce-agent",
    });
  },
});

export const likeProduct = action({
  args: { productId: v.string() },
  handler: async (ctx, { productId }) => {
    return runLink(ctx, components.galya, {
      userId: await userId(ctx),
      tableName: "products",
      documentId: productId,
    });
  },
});
