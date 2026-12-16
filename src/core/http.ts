/** Minimal HTTP client for the Galya API (https://galya.io/docs). No dependencies. */

export const DEFAULT_BASE_URL = "https://api.galya.io";

export type GalyaConfig = {
  /** Workspace secret `galya_sk_…`, or account key `galya_ak_…` with `workspaceId`. */
  apiKey?: string;
  /** Workspace public id `wsp_…`. Only needed with an account key. */
  workspaceId?: string;
  /** Defaults to https://api.galya.io. A trailing `/v1` is accepted. */
  baseUrl?: string;
  /** Per-request timeout. Default 10s. */
  timeoutMs?: number;
  fetch?: typeof fetch;
};

export class GalyaApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "GalyaApiError";
  }
  /** Network errors, timeouts, 408, 429 and 5xx are worth retrying. */
  get retryable(): boolean {
    return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500;
  }
}

export function normalizeBaseUrl(url?: string): string {
  return (url?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, "").replace(/\/v1$/, "");
}

export class GalyaHttp {
  readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly workspaceId?: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: GalyaConfig) {
    const apiKey = config.apiKey?.trim();
    if (!apiKey) {
      throw new GalyaApiError(
        "GALYA_API_KEY is not set. Set it on the Convex deployment (npx convex env set GALYA_API_KEY galya_sk_...) and pass it to the component in convex.config.ts.",
        0,
        "missing_api_key",
      );
    }
    if (apiKey.startsWith("galya_pk_")) {
      throw new GalyaApiError("galya_pk_ keys are publishable (browser only). Use a workspace secret galya_sk_.", 0, "publishable_key");
    }
    this.apiKey = apiKey;
    this.workspaceId = config.workspaceId?.trim() || undefined;
    this.baseUrl = normalizeBaseUrl(config.baseUrl);
    this.timeoutMs = config.timeoutMs ?? 10_000;
    this.fetchImpl = config.fetch ?? globalThis.fetch.bind(globalThis);
  }

  async request<T>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    opts: { query?: Record<string, string | number | undefined>; body?: unknown; timeoutMs?: number } = {},
  ): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(opts.query ?? {})) {
      if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    }
    const headers: Record<string, string> = { "X-API-Key": this.apiKey, Accept: "application/json" };
    if (this.workspaceId) headers["X-Galya-Workspace-Id"] = this.workspaceId;
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    let res: Response;
    try {
      res = await this.fetchImpl(url.toString(), {
        method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: AbortSignal.timeout(opts.timeoutMs ?? this.timeoutMs),
      });
    } catch (e) {
      const name = e instanceof Error ? e.name : "";
      throw new GalyaApiError(name === "TimeoutError" ? "Galya request timed out" : `Galya request failed: ${String(e)}`, 0, name === "TimeoutError" ? "timeout" : "network");
    }
    const text = await res.text();
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
    if (!res.ok) {
      const b = (body && typeof body === "object" ? body : {}) as { error?: string; message?: string };
      throw new GalyaApiError(b.message || b.error || `HTTP ${res.status}`, res.status, b.error, body);
    }
    return body as T;
  }
}
