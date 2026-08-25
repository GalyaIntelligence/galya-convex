/* eslint-disable */
/**
 * Generated `ComponentApi` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex codegen --component-dir ./src/component`.
 * @module
 */

import type { FunctionReference } from "convex/server";

type Credentials = {
  apiKey?: string;
  workspaceId?: string;
  baseUrl?: string;
};

type ContentType = "text" | "image" | "audio" | "video";

type SyncedDocument = {
  _id: string;
  _creationTime: number;
  tableName: string;
  documentId: string;
  url: string;
  galyaEntityId: string;
  contentType: ContentType;
  updatedAt: number;
};

/**
 * App-facing API for `components.galya` after `app.use(galya)`.
 * Component public functions are called with ctx.runQuery / runMutation / runAction
 * (or scheduler.runAfter) — they are not callable from the browser directly.
 */
export type ComponentApi = {
  mapping: {
    get: FunctionReference<
      "query",
      "internal",
      { tableName: string; documentId: string },
      SyncedDocument | null
    >;
  };
  galya: {
    indexDocument: FunctionReference<
      "action",
      "internal",
      {
        tableName: string;
        documentId: string;
        url: string;
        content?: string;
        type?: ContentType;
        credentials?: Credentials;
      },
      {
        tableName: string;
        documentId: string;
        galyaEntityId: string;
        created: boolean;
      }
    >;
    deleteDocument: FunctionReference<
      "action",
      "internal",
      {
        tableName: string;
        documentId: string;
        galyaEntityId?: string;
        credentials?: Credentials;
      },
      { deleted: boolean; galyaEntityId?: string }
    >;
    backfillPage: FunctionReference<
      "action",
      "internal",
      {
        items: Array<{
          tableName: string;
          documentId: string;
          url: string;
          content?: string;
          type?: ContentType;
          galyaEntityId?: string;
        }>;
        credentials?: Credentials;
      },
      | { status: "complete"; mappings: Array<{ tableName: string; documentId: string; galyaEntityId: string }> }
      | { status: "submitted"; jobId: string }
    >;
    ensureUser: FunctionReference<
      "action",
      "internal",
      { userId?: string; name?: string; credentials?: Credentials },
      { userId: string; created: boolean }
    >;
    link: FunctionReference<
      "action",
      "internal",
      {
        userId?: string;
        userName?: string;
        tableName?: string;
        documentId?: string;
        url?: string;
        content?: string;
        type?: ContentType;
        contentEntityId?: string;
        rel?: "about" | "authored_by" | "member_of" | "references";
        weight?: number;
        credentials?: Credentials;
      },
      Record<string, unknown>
    >;
    search: FunctionReference<
      "action",
      "internal",
      {
        userId?: string;
        inTermsOfEntityType?: "content" | "place" | "brand" | "user" | "website" | "file";
        query: string;
        credentials?: Credentials;
      },
      { results: Array<Record<string, unknown>> }
    >;
    rerank: FunctionReference<
      "action",
      "internal",
      {
        userId?: string;
        inTermsOfEntityType?: "content" | "place" | "brand" | "user" | "website" | "file";
        tableName?: string;
        documentIds?: string[];
        candidates?: Array<{
          url: string;
          type?: ContentType;
          content?: string;
          documentId?: string;
          galyaEntityId?: string;
        }>;
        credentials?: Credentials;
      },
      { results: Array<Record<string, unknown>> }
    >;
    ask: FunctionReference<
      "action",
      "internal",
      {
        userId?: string;
        inTermsOfEntityType?: "content" | "place" | "brand" | "user" | "website" | "file";
        query: string;
        credentials?: Credentials;
      },
      unknown
    >;
    explain: FunctionReference<
      "action",
      "internal",
      {
        userId?: string;
        inTermsOfEntityType?: "content" | "place" | "brand" | "user" | "website" | "file";
        query: string;
        domain?: "discovery" | "design" | "decisions" | "data";
        task?: "coding-agent" | "commerce-agent" | "design-agent" | "insight-agent";
        credentials?: Credentials;
      },
      { explanation: string }
    >;
  };
};
