import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { AgentName, IssueState, LedgerIssue, RiskLevel, SonarIssue } from "../domain.js";
import { issueIdentity } from "../domain.js";

export class IssueLedger {
  private issues = new Map<string, LedgerIssue>();
  private loaded = false;

  public constructor(private readonly filePath: string) {}

  public async load(): Promise<void> {
    try {
      const data = JSON.parse(await readFile(this.filePath, "utf8")) as LedgerIssue[];
      this.issues = new Map(data.map((issue) => [issueIdentity(issue), issue]));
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
      updatedAt: now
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

  public get(key: string): LedgerIssue | undefined { return this.issues.get(key); }
  public values(): LedgerIssue[] { return [...this.issues.values()]; }

  private ensureLoaded(): void { if (!this.loaded) throw new Error("IssueLedger.load() must be called first"); }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.tmp`;
    await writeFile(temporary, `${JSON.stringify(this.values(), null, 2)}\n`, "utf8");
    await rename(temporary, this.filePath);
  }
}
