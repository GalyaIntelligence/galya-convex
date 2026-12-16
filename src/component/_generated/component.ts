/* eslint-disable */
/**
 * Generated `ComponentApi` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type { FunctionReference } from "convex/server";

/**
 * A utility for referencing a Convex component's exposed API.
 *
 * Useful when expecting a parameter like `components.myComponent`.
 * Usage:
 * ```ts
 * async function myFunction(ctx: QueryCtx, component: ComponentApi) {
 *   return ctx.runQuery(component.someFile.someQuery, { ...args });
 * }
 * ```
 */
export type ComponentApi<Name extends string | undefined = string | undefined> =
  {
    api: {
      getItem: FunctionReference<
        "action",
        "internal",
        { id: string; schema?: string },
        any,
        Name
      >;
      listItems: FunctionReference<
        "action",
        "internal",
        {
          cursor?: string;
          include?: string;
          schema?: string;
          status?: "pending" | "ready" | "failed";
          where?: string;
        },
        any,
        Name
      >;
      recommend: FunctionReference<
        "action",
        "internal",
        {
          excludeInteracted?: boolean;
          limit?: number;
          schema?: string;
          timeoutMs?: number;
          userId: string;
          where?: string;
        },
        any,
        Name
      >;
      rerank: FunctionReference<
        "action",
        "internal",
        {
          itemIds: Array<string>;
          schema?: string;
          timeoutMs?: number;
          userId: string;
          where?: string;
        },
        any,
        Name
      >;
      schemas: FunctionReference<"action", "internal", {}, any, Name>;
      search: FunctionReference<
        "action",
        "internal",
        {
          limit?: number;
          query: string;
          schema?: string;
          timeoutMs?: number;
          userId?: string;
          where?: string;
        },
        any,
        Name
      >;
      taste: FunctionReference<
        "action",
        "internal",
        { schema?: string; userId: string },
        any,
        Name
      >;
      user: FunctionReference<"action", "internal", { body: any }, any, Name>;
    };
    queue: {
      enqueueDeleteItem: FunctionReference<
        "mutation",
        "internal",
        { itemId: string; schema: string },
        any,
        Name
      >;
      enqueueDeleteUser: FunctionReference<
        "mutation",
        "internal",
        { userId: string },
        any,
        Name
      >;
      enqueueInteractions: FunctionReference<
        "mutation",
        "internal",
        {
          interactions: Array<{
            at?: string;
            context?: any;
            dwell_ms?: number;
            id?: string;
            item_id: string;
            tag: string;
          }>;
          schema: string;
          userId: string;
        },
        any,
        Name
      >;
      enqueueItems: FunctionReference<
        "mutation",
        "internal",
        {
          items: Array<{
            id: string;
            image_url?: string;
            metadata?: any;
            readout?: any;
            text?: string;
            title?: string;
          }>;
          schema: string;
        },
        any,
        Name
      >;
      itemSync: FunctionReference<
        "query",
        "internal",
        { itemIds: Array<string>; schema: string },
        any,
        Name
      >;
      kick: FunctionReference<"mutation", "internal", {}, any, Name>;
      retryFailed: FunctionReference<"mutation", "internal", {}, any, Name>;
      status: FunctionReference<"query", "internal", {}, any, Name>;
    };
  };
