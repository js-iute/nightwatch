import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { AgentName, IssueLifecycle, IssueObservation, IssueState, LedgerIssue, RiskLevel, ScanRecord, SonarIssue, StrategyPlan } from "../domain.js";
import { issueIdentity } from "../domain.js";

interface LedgerFile {
  schemaVersion: 2;
  issues: LedgerIssue[];
  scans: ScanRecord[];
  strategies: StrategyPlan[];
}

export class IssueLedger {
  private issues = new Map<string, LedgerIssue>();
  private scans = new Map<string, ScanRecord>();
  private strategies = new Map<string, StrategyPlan>();
  private loaded = false;

  public constructor(private readonly filePath: string) {}

  public async load(): Promise<void> {
    try {
      const data = JSON.parse(await readFile(this.filePath, "utf8")) as LedgerFile | LedgerIssue[];
      const issues = Array.isArray(data) ? data : data.issues;
      this.issues = new Map(issues.map((issue) => [issueIdentity(issue), issue]));
      this.scans = new Map(Array.isArray(data) ? [] : data.scans.map((scan) => [scan.scanId, scan]));
      this.strategies = new Map(Array.isArray(data) ? [] : (data.strategies ?? []).map((strategy) => [strategy.strategyId, strategy]));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    this.loaded = true;
  }

  public async upsert(issue: SonarIssue, runId: string): Promise<LedgerIssue> {
    this.ensureLoaded();
    const key = issueIdentity(issue);
    const now = new Date().toISOString();
    const current = this.issues.get(key);
    const next: LedgerIssue = {
      ...current,
      ...issue,
      runId,
      state: current?.state ?? "discovered",
      attempt: current?.attempt ?? 0,
      firstSeenAt: current?.firstSeenAt ?? issue.firstSeenAt,
      lastSeenAt: now,
      updatedAt: now,
      ...(current?.lifecycle === undefined ? {} : { lifecycle: current.lifecycle }),
      ...(current?.observations === undefined ? {} : { observations: current.observations })
    };
    this.issues.set(key, next);
    await this.persist();
    return next;
  }

  public async transition(key: string, state: IssueState, runId: string, details: { risk?: RiskLevel; priority?: number; reason?: string } = {}): Promise<LedgerIssue> {
    this.ensureLoaded();
    const current = this.issues.get(key);
    if (!current) throw new Error(`Unknown issue identity: ${key}`);
    const next: LedgerIssue = {
      ...current,
      state,
      runId,
      updatedAt: new Date().toISOString(),
      ...(details.risk === undefined ? {} : { risk: details.risk }),
      ...(details.priority === undefined ? {} : { priority: details.priority }),
      ...(state === "failed" ? { failureReason: details.reason ?? "unspecified failure" } : {}),
      ...(state === "skipped" ? { skipReason: details.reason ?? "unspecified skip" } : {})
    };
    this.issues.set(key, next);
    await this.persist();
    return next;
  }

  public async claim(key: string, owner: AgentName, runId: string, leaseMs: number, now = Date.now()): Promise<LedgerIssue> {
    this.ensureLoaded();
    const current = this.issues.get(key);
    if (!current) throw new Error(`Unknown issue identity: ${key}`);
    if (current.lease && Date.parse(current.lease.expiresAt) > now && current.lease.owner !== owner) {
      throw new Error(`Issue ${key} is leased by ${current.lease.owner}`);
    }
    const next = { ...current, state: "claimed" as const, runId, attempt: current.attempt + 1, updatedAt: new Date(now).toISOString(), lease: { owner, expiresAt: new Date(now + leaseMs).toISOString() } };
    this.issues.set(key, next);
    await this.persist();
    return next;
  }

  public async recordScan(scan: ScanRecord, issues: SonarIssue[]): Promise<void> {
    this.ensureLoaded();
    if (this.scans.has(scan.scanId)) return;
    if (scan.issueCount !== issues.length) throw new Error(`Scan ${scan.scanId} issue count does not match observations`);
    if (scan.outcome === "failed") {
      this.scans.set(scan.scanId, scan);
      await this.persist();
      return;
    }
    const seenKeys = new Set<string>();
    for (const issue of issues) {
      const key = issueIdentity(issue);
      seenKeys.add(key);
      const current = this.issues.get(key);
      const previous = current?.observations?.at(-1);
      const lifecycle = classifyLifecycle(current, previous, issue);
      const observedIssue: SonarIssue = { ...issue, firstSeenAt: current?.firstSeenAt ?? scan.timestamp, lastSeenAt: scan.timestamp };
      const observation = { scanId: scan.scanId, observedAt: scan.timestamp, projectKey: scan.projectKey, branch: scan.branch, lifecycle, issue: observedIssue };
      const next: LedgerIssue = {
        ...current,
        ...observedIssue,
        runId: scan.scanId,
        state: current?.state ?? "discovered",
        attempt: current?.attempt ?? 0,
        firstSeenAt: current?.firstSeenAt ?? scan.timestamp,
        lastSeenAt: scan.timestamp,
        updatedAt: scan.timestamp,
        lifecycle,
        observations: [...(current?.observations ?? []), observation]
      };
      this.issues.set(key, next);
    }
    for (const [key, current] of this.issues) {
      if (seenKeys.has(key) || current.projectKey !== scan.projectKey) continue;
      const previous = current.observations?.at(-1);
      if (!previous || previous.branch !== scan.branch) continue;
      const lifecycle: IssueLifecycle = current.lifecycle === "resolved" ? "unchanged" : "resolved";
      const resolvedIssue: SonarIssue = { ...current, status: "RESOLVED", lastSeenAt: current.lastSeenAt };
      this.issues.set(key, {
        ...current,
        lifecycle,
        updatedAt: scan.timestamp,
        observations: [...(current.observations ?? []), { scanId: scan.scanId, observedAt: scan.timestamp, projectKey: scan.projectKey, branch: scan.branch, lifecycle, issue: resolvedIssue }]
      });
    }
    this.scans.set(scan.scanId, scan);
    await this.persist();
  }

  public scansList(): ScanRecord[] { return [...this.scans.values()]; }
  public async saveStrategy(strategy: StrategyPlan): Promise<void> {
    this.ensureLoaded();
    if (this.strategies.has(strategy.strategyId)) return;
    this.strategies.set(strategy.strategyId, strategy);
    await this.persist();
  }
  public strategiesList(): StrategyPlan[] { return [...this.strategies.values()]; }
  public get(key: string): LedgerIssue | undefined { return this.issues.get(key); }
  public values(): LedgerIssue[] { return [...this.issues.values()]; }

  private ensureLoaded(): void { if (!this.loaded) throw new Error("IssueLedger.load() must be called first"); }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.tmp`;
    const data: LedgerFile = { schemaVersion: 2, issues: this.values(), scans: this.scansList(), strategies: this.strategiesList() };
    await writeFile(temporary, `${JSON.stringify(data, null, 2)}\n`, "utf8");
    await rename(temporary, this.filePath);
  }
}

function classifyLifecycle(current: LedgerIssue | undefined, previous: IssueObservation | undefined, issue: SonarIssue): IssueLifecycle {
  if (!current || !previous) return "new";
  if (current.lifecycle === "resolved" || previous.issue.status === "RESOLVED") return "reopened";
  return issueSignature(previous.issue) === issueSignature(issue) ? "unchanged" : "changed";
}

function issueSignature(issue: SonarIssue): string {
  return JSON.stringify({ issueKey: issue.issueKey, projectKey: issue.projectKey, rule: issue.rule, component: issue.component, line: issue.line ?? null, message: issue.message, severity: issue.severity, type: issue.type, status: issue.status, effort: issue.effort ?? null, permalink: issue.permalink ?? null, fingerprint: issue.fingerprint });
}
