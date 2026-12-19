import type { SonarIssue } from "../domain.js";

export interface SonarIssueSearchResponse {
  issues: Array<{
    key: string;
    project: string;
    rule: string;
    component: string;
    line?: number;
    message: string;
    severity: string;
    type: string;
    status: string;
    effort?: string;
    permalink?: string;
    hash?: string;
  }>;
  total: number;
  paging?: { pageIndex: number; pageSize: number; total: number };
}

export interface SonarClientOptions {
  hostUrl: string;
  token: string;
  organization?: string;
  fetcher?: typeof fetch;
  maxAttempts?: number;
  retryDelayMs?: number;
}

export class SonarCloudClient {
  private readonly fetcher: typeof fetch;
  private readonly maxAttempts: number;
  private readonly retryDelayMs: number;

  public constructor(private readonly options: SonarClientOptions) {
    this.fetcher = options.fetcher ?? fetch;
    this.maxAttempts = options.maxAttempts ?? 3;
    this.retryDelayMs = options.retryDelayMs ?? 100;
    if (!options.hostUrl.startsWith("https://")) throw new Error("SonarQube Cloud host must use HTTPS");
    if (!options.token) throw new Error("SonarQube token is required");
  }

  public async searchOpenIssues(projectKey: string, branch: string, pageSize = 100): Promise<SonarIssue[]> {
    if (!Number.isInteger(pageSize) || pageSize <= 0) throw new Error("SonarQube page size must be a positive integer");
    const issues: SonarIssue[] = [];
    let page = 1;
    let total = Number.POSITIVE_INFINITY;
    while (issues.length < total) {
      const response = await this.request<SonarIssueSearchResponse>("/api/issues/search", {
        componentKeys: projectKey,
        ...(this.options.organization === undefined ? {} : { organization: this.options.organization }),
        branch,
        statuses: "OPEN,CONFIRMED,REOPENED",
        p: page,
        ps: pageSize
      });
      validateSearchResponse(response);
      total = response.paging?.total ?? response.total;
      for (const raw of response.issues) issues.push(normalizeIssue(raw));
      if (response.issues.length === 0 || issues.length >= total) break;
      page += 1;
    }
    return issues;
  }

  public async qualityGate(projectKey: string, branch: string): Promise<unknown> {
    return this.request("/api/qualitygates/project_status", { projectKey, branch });
  }

  private async request<T>(path: string, params: Record<string, string | number>): Promise<T> {
    const url = new URL(path, this.options.hostUrl);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    let lastError: unknown;
    let lastRetryAfter: string | null = null;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      try {
        const response = await this.fetcher(url, { headers: { Authorization: `Bearer ${this.options.token}`, Accept: "application/json" } });
        if (response.ok) return await response.json() as T;
        if (response.status === 401 || response.status === 403) throw new Error(`SonarQube authentication failed (${response.status})`);
        if (response.status !== 429 && response.status < 500) throw new Error(`SonarQube request failed (${response.status})`);
        lastError = new Error(`SonarQube transient response (${response.status})`);
        lastRetryAfter = response.status === 429 ? response.headers.get("retry-after") : null;
      } catch (error) {
        if (error instanceof Error && /authentication failed|request failed/.test(error.message)) throw error;
        lastError = error;
      }
      if (attempt < this.maxAttempts) {
        const retryDelay = this.retryDelayMs * 2 ** (attempt - 1);
        const retryAfter = lastError instanceof Error && lastError.message.startsWith("SonarQube transient response (429)")
          ? retryAfterMs(lastRetryAfter)
          : undefined;
        await delay(Math.max(retryDelay, retryAfter ?? 0));
      }
    }
    throw new Error(`SonarQube request exhausted retries: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
  }
}

function validateSearchResponse(value: SonarIssueSearchResponse): asserts value is SonarIssueSearchResponse {
  if (!value || !Array.isArray(value.issues) || !Number.isInteger(value.total) || value.total < 0) {
    throw new Error("SonarQube response malformed: expected a non-negative total and issues array");
  }
  for (const issue of value.issues) {
    if (!issue || typeof issue.key !== "string" || typeof issue.project !== "string" || typeof issue.rule !== "string" || typeof issue.component !== "string" || typeof issue.message !== "string" || typeof issue.severity !== "string" || typeof issue.type !== "string" || typeof issue.status !== "string") {
      throw new Error("SonarQube response malformed: issue fields are invalid");
    }
    if (issue.line !== undefined && !Number.isInteger(issue.line)) throw new Error("SonarQube response malformed: issue line is invalid");
  }
}

function retryAfterMs(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? undefined : Math.max(0, timestamp - Date.now());
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function normalizeIssue(raw: SonarIssueSearchResponse["issues"][number]): SonarIssue {
  const now = new Date().toISOString();
  return {
    issueKey: raw.key,
    projectKey: raw.project,
    rule: raw.rule,
    component: raw.component,
    ...(raw.line === undefined ? {} : { line: raw.line }),
    message: raw.message,
    severity: raw.severity,
    type: raw.type,
    status: raw.status,
    ...(raw.effort === undefined ? {} : { effort: raw.effort }),
    ...(raw.permalink === undefined ? {} : { permalink: raw.permalink }),
    fingerprint: raw.hash ?? `${raw.component}:${raw.line ?? ""}:${raw.rule}:${raw.message}`,
    firstSeenAt: now,
    lastSeenAt: now
  };
}
