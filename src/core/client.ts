import { GalyaApiError, galyaApiV1BaseUrl, GALYA_DEFAULT_API_V1_BASE_URL } from "@galya/agents";
import type { GalyaApiClientOptions } from "@galya/agents";

export type GalyaCredentials = {
  apiKey?: string;
  workspaceId?: string;
  baseUrl?: string;
  fetch?: typeof fetch;
};

export function resolveCredentials(opts: GalyaCredentials = {}): GalyaApiClientOptions {
  const apiKey = opts.apiKey?.trim() || process.env.GALYA_API_KEY?.trim() || "";
  if (!apiKey) {
    throw new Error(
      "GALYA_API_KEY is required (workspace secret galya_wsk_… or account secret galya_sk_…). Pass it on the action or set it in the Convex deployment env.",
    );
  }
  if (apiKey.startsWith("galya_wpub_") || apiKey.startsWith("galya_pub_")) {
    throw new Error(
      "GalyaApiClient: publishable keys are for browser ingest only; use a workspace secret (galya_wsk_…) or account secret (galya_sk_…)",
    );
  }
  const workspaceId = opts.workspaceId?.trim() || process.env.GALYA_WORKSPACE_ID?.trim() || "";
  const baseUrl = opts.baseUrl?.trim() || process.env.GALYA_API_BASE_URL?.trim() || "";
  return {
    apiKey,
    workspaceId: workspaceId || undefined,
    baseUrl: baseUrl || undefined,
    fetch: opts.fetch,
  };
}

function trimSlash(s: string): string {
  return s.replace(/\/+$/, "");
}

function joinUrl(base: string, path: string): string {
  const b = trimSlash(base);
  const p = path.startsWith("/") ? path : `/${path}`;
  return `${b}${p}`;
}

/**
 * HTTP client for current api.galya.io/v1 (entity upsert, batch jobs, link, search, language).
 * Implemented here so this package does not depend on unpublished @galya/agents method names.
 */
export class GalyaHttp {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly workspaceId?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: GalyaCredentials = {}) {
    const resolved = resolveCredentials(opts);
    this.baseUrl = galyaApiV1BaseUrl(resolved.baseUrl ?? GALYA_DEFAULT_API_V1_BASE_URL);
    this.apiKey = resolved.apiKey;
    this.workspaceId = resolved.workspaceId;
    this.fetchImpl = resolved.fetch ?? globalThis.fetch.bind(globalThis);
  }

  async request<T>(
    method: string,
    path: string,
    init?: { query?: Record<string, string | undefined>; body?: unknown },
  ): Promise<T> {
    let url = joinUrl(this.baseUrl, path);
    if (init?.query) {
      const u = new URL(url);
      for (const [k, v] of Object.entries(init.query)) {
        if (v !== undefined && v !== "") u.searchParams.set(k, v);
      }
      url = u.toString();
    }
    const headers: Record<string, string> = {
      "X-API-Key": this.apiKey,
      Accept: "application/json",
    };
    if (this.workspaceId) headers["X-Galya-Workspace-Id"] = this.workspaceId;
    let body: string | undefined;
    if (init?.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(init.body);
    }
    const res = await this.fetchImpl(url, { method, headers, body });
    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text) as unknown;
      } catch {
        parsed = text;
      }
    }
    if (!res.ok) {
      const errObj =
        parsed && typeof parsed === "object" && parsed !== null && "error" in parsed
          ? (parsed as { error?: string; code?: string })
          : undefined;
      throw new GalyaApiError(errObj?.error ?? `HTTP ${res.status}`, res.status, errObj?.code, parsed);
    }
    return parsed as T;
  }
}

export function createGalyaClient(opts: GalyaCredentials = {}): GalyaHttp {
  return new GalyaHttp(opts);
}
