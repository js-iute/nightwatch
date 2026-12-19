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
    const issues: SonarIssue[] = [];
    let page = 1;
    let total = Number.POSITIVE_INFINITY;
    while (issues.length < total) {
      const response = await this.request<SonarIssueSearchResponse>("/api/issues/search", {
        componentKeys: projectKey,
        branch,
        statuses: "OPEN,CONFIRMED,REOPENED",
        p: page,
        ps: pageSize
      });
      total = response.total;
      for (const raw of response.issues) issues.push(normalizeIssue(raw));
      if (response.issues.length === 0) break;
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
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      try {
        const response = await this.fetcher(url, { headers: { Authorization: `Bearer ${this.options.token}`, Accept: "application/json" } });
        if (response.ok) return await response.json() as T;
        if (response.status === 401 || response.status === 403) throw new Error(`SonarQube authentication failed (${response.status})`);
        if (response.status !== 429 && response.status < 500) throw new Error(`SonarQube request failed (${response.status})`);
        lastError = new Error(`SonarQube transient response (${response.status})`);
      } catch (error) {
        if (error instanceof Error && /authentication failed|request failed/.test(error.message)) throw error;
        lastError = error;
      }
      if (attempt < this.maxAttempts) await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs * 2 ** (attempt - 1)));
    }
    throw new Error(`SonarQube request exhausted retries: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
  }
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
