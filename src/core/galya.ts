import type { ContentObject, ContentType, Domain, Entity, EntityType, Task } from "@galya/agents";
import { GalyaApiError } from "@galya/agents";
import type { GalyaHttp } from "./client.js";

export type EntityLinkRel = "about" | "authored_by" | "member_of" | "references";

export type GalyaContentObject = ContentObject & {
  skip_url_fetch?: boolean;
  skip_media_enrich?: boolean;
  ref?: string;
};

export type CatalogItem = {
  url: string;
  type?: ContentType;
  content?: string;
  contentId?: string;
  galyaEntityId?: string;
};

export type MappedResult = Entity & {
  documentId?: string;
  url?: string;
  ref?: string;
};

export type BatchJobAccepted = {
  job_id: string;
  status?: string;
  status_path?: string;
};

export type BatchJobResultRow = { entity_id: string; created?: boolean };

export function toContentObject(item: CatalogItem): GalyaContentObject {
  const type: ContentType = item.type ?? "text";
  const content = item.content?.trim() || item.url;
  return {
    url: item.url,
    type,
    content,
    skip_url_fetch: true,
    ...(item.contentId ? { id: item.contentId } : {}),
  };
}

export async function indexContent(
  client: GalyaHttp,
  item: CatalogItem,
): Promise<{ galyaEntityId: string; created?: boolean }> {
  const payload: Record<string, unknown> = { content: toContentObject(item) };
  if (item.galyaEntityId) payload.id = item.galyaEntityId;
  const created = await client.request<{ id?: string; entity_id?: string; created?: boolean }>(
    "POST",
    "/entity",
    { body: payload },
  );
  const galyaEntityId = created.entity_id || created.id;
  if (!galyaEntityId) {
    throw new Error("createEntity: response missing entity id");
  }
  return { galyaEntityId, created: created.created };
}

export async function deleteContent(
  client: GalyaHttp,
  galyaEntityId: string,
): Promise<{ success: boolean }> {
  return client.request<{ success: boolean }>("DELETE", "/entity", {
    query: { entity_id: galyaEntityId },
  });
}

export function isBatchJobAccepted(result: unknown): result is BatchJobAccepted {
  if (!result || typeof result !== "object") return false;
  const row = result as Record<string, unknown>;
  return typeof row.job_id === "string" && !Array.isArray(row.results);
}

export async function submitBatch(
  client: GalyaHttp,
  items: CatalogItem[],
): Promise<
  | { status: "complete"; results: BatchJobResultRow[] }
  | { status: "submitted"; jobId: string; statusPath?: string }
> {
  const submitted = await client.request<Record<string, unknown>>("POST", "/entity/batch", {
    body: {
      content: items.map((item) => toContentObject(item)),
      ids: items.map((item) => item.galyaEntityId ?? null),
    },
  });
  if (isBatchJobAccepted(submitted)) {
    return {
      status: "submitted",
      jobId: submitted.job_id,
      statusPath: submitted.status_path,
    };
  }
  const results = Array.isArray(submitted.results) ? (submitted.results as BatchJobResultRow[]) : [];
  return { status: "complete", results };
}

export function batchJobFailed(job: Record<string, unknown>): boolean {
  const status = typeof job.status === "string" ? job.status : "";
  return /fail|error/i.test(status);
}

export function batchJobResults(job: Record<string, unknown>): BatchJobResultRow[] | undefined {
  const results = job.results;
  if (!Array.isArray(results) || results.length === 0) return undefined;
  return results as BatchJobResultRow[];
}

export async function getBatchJob(
  client: GalyaHttp,
  jobId: string,
): Promise<Record<string, unknown>> {
  return client.request<Record<string, unknown>>(
    "GET",
    `/entity/batch/jobs/${encodeURIComponent(jobId)}`,
  );
}

export async function ensureUser(
  client: GalyaHttp,
  args: { userId: string; name?: string },
): Promise<{ userId: string; created: boolean }> {
  try {
    await client.request<Entity>("GET", "/entity", { query: { entity_id: args.userId } });
    return { userId: args.userId, created: false };
  } catch (err) {
    if (!(err instanceof GalyaApiError) || err.status !== 404) {
      throw err;
    }
  }
  await client.request("POST", "/entity", {
    body: {
      type: "user",
      id: args.userId,
      name: args.name?.trim() || args.userId,
    },
  });
  return { userId: args.userId, created: true };
}

export async function linkTaste(
  client: GalyaHttp,
  args: {
    userId: string;
    contentEntityId: string;
    rel?: EntityLinkRel;
    weight?: number;
  },
) {
  return client.request<Record<string, unknown>>("POST", `/entity/${encodeURIComponent(args.userId)}/link`, {
    body: {
      entity_id: args.contentEntityId,
      rel: args.rel,
      weight: args.weight,
    },
  });
}

export async function searchTaste(
  client: GalyaHttp,
  args: {
    relativeToEntityId: string;
    inTermsOfEntityType?: EntityType;
    query: string;
  },
) {
  return client.request<{ results: Entity[] }>("POST", "/search", {
    query: {
      relative_to_entity_id: args.relativeToEntityId,
      in_terms_of_entity_type: args.inTermsOfEntityType ?? "content",
    },
    body: { query: args.query },
  });
}

export type RerankCandidate = CatalogItem & {
  documentId?: string;
  ref?: string;
};

export async function rerankTaste(
  client: GalyaHttp,
  args: {
    relativeToEntityId: string;
    inTermsOfEntityType?: EntityType;
    candidates: RerankCandidate[];
  },
) {
  const candidates = args.candidates.map((item) => {
    const base = toContentObject(item);
    const ref = item.ref ?? item.documentId;
    return ref ? { ...base, ref } : base;
  });
  return client.request<{ results: Entity[] }>("POST", "/rerank", {
    query: {
      relative_to_entity_id: args.relativeToEntityId,
      in_terms_of_entity_type: args.inTermsOfEntityType ?? "content",
    },
    body: { candidates },
  });
}

export async function askTaste(
  client: GalyaHttp,
  args: {
    relativeToEntityId: string;
    inTermsOfEntityType?: EntityType;
    query: string;
  },
) {
  return client.request("POST", "/ask", {
    query: {
      relative_to_entity_id: args.relativeToEntityId,
      in_terms_of_entity_type: args.inTermsOfEntityType ?? "content",
    },
    body: { query: args.query },
  });
}

export async function explainTaste(
  client: GalyaHttp,
  args: {
    relativeToEntityId: string;
    inTermsOfEntityType?: EntityType;
    query: string;
    domain?: Domain;
    task?: Task;
  },
) {
  return client.request<{ explanation: string }>("POST", "/explain", {
    query: {
      relative_to_entity_id: args.relativeToEntityId,
      in_terms_of_entity_type: args.inTermsOfEntityType ?? "content",
      domain: args.domain,
      task: args.task,
    },
    body: { query: args.query },
  });
}

export function attachDocumentIds(
  results: Entity[],
  lookup: {
    byGalyaId?: Map<string, string>;
    byUrl?: Map<string, string>;
    byRef?: Map<string, string>;
  },
): MappedResult[] {
  return results.map((result) => {
    const extra = result as Entity & { ref?: string; url?: string };
    const documentId =
      (extra.ref ? lookup.byRef?.get(extra.ref) : undefined) ??
      lookup.byGalyaId?.get(result.id) ??
      (extra.url ? lookup.byUrl?.get(extra.url) : undefined) ??
      extra.ref;
    return documentId ? { ...result, documentId } : result;
  });
}
