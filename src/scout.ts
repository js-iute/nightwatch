import type { ScanRecord, SonarIssue } from "./domain.js";
import { issueIdentity, type LedgerIssue } from "./domain.js";
import { IssueLedger } from "./persistence/ledger.js";
import type { SonarCloudClient } from "./integrations/sonar-cloud.js";

export interface ScoutScanOptions {
  client: SonarCloudClient;
  ledger: IssueLedger;
  projectKey: string;
  branch: string;
  runId: string;
  scanId?: string;
  now?: () => string;
}

/** Fetches the live issue set and records each normalized issue before Scout proceeds. */
export async function scanAndPersistIssues(options: ScoutScanOptions): Promise<LedgerIssue[]> {
  await options.ledger.load();
  const scanId = options.scanId ?? options.runId;
  const timestamp = options.now?.() ?? new Date().toISOString();
  try {
    const issues = await options.client.searchOpenIssues(options.projectKey, options.branch);
    const scan: ScanRecord = { scanId, runId: options.runId, timestamp, projectKey: options.projectKey, branch: options.branch, issueCount: issues.length, outcome: "succeeded" };
    await options.ledger.recordScan(scan, issues);
    return issues.map((issue) => options.ledger.get(issueIdentity(issue))).filter((issue): issue is LedgerIssue => issue !== undefined);
  } catch (error) {
    const failedScan: ScanRecord = { scanId, runId: options.runId, timestamp, projectKey: options.projectKey, branch: options.branch, issueCount: 0, outcome: "failed" };
    await options.ledger.recordScan(failedScan, []);
    throw error;
  }
}

export function issueKeys(issues: SonarIssue[]): string[] {
  return issues.map((issue) => issueIdentity(issue));
}
