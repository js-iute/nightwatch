export const ISSUE_STATES = [
  "discovered",
  "planned",
  "claimed",
  "branch_created",
  "delegated",
  "repair_completed",
  "tests_running",
  "sonar_pending",
  "verified",
  "pending_approval",
  "skipped",
  "failed",
  "blocked"
] as const;

export type IssueState = (typeof ISSUE_STATES)[number];
export type AgentName = "scout" | "strategist" | "repair-engineer" | "inspector" | "system";
export type RiskLevel = "low" | "medium" | "high";
export type IssueLifecycle = "new" | "unchanged" | "changed" | "resolved" | "reopened";
export type ScanOutcome = "succeeded" | "failed";
export type StrategyEvidenceSource = "sonarqube" | "derived";
export type StrategyRelationshipKind = "dependency" | "potential_conflict";

export interface SonarIssue {
  issueKey: string;
  projectKey: string;
  rule: string;
  component: string;
  line?: number;
  message: string;
  severity: string;
  type: string;
  status: string;
  effort?: string;
  permalink?: string;
  fingerprint: string;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface IssueObservation {
  scanId: string;
  observedAt: string;
  projectKey: string;
  branch: string;
  lifecycle: IssueLifecycle;
  issue: SonarIssue;
}

export interface ScanRecord {
  scanId: string;
  runId?: string;
  timestamp: string;
  projectKey: string;
  branch: string;
  issueCount: number;
  outcome: ScanOutcome;
}

export interface StrategyEvidence {
  source: StrategyEvidenceSource;
  fact: string;
}

export interface StrategyRelationship {
  fromIssueKey: string;
  toIssueKey: string;
  kind: StrategyRelationshipKind;
  evidence: string;
}

export interface StrategyGroup {
  groupId: string;
  issueKeys: string[];
  basis: string;
}

export interface StrategyRecommendation {
  issueKey: string;
  groupId?: string;
  priority: number;
  risk: RiskLevel;
  evidence: StrategyEvidence[];
  reasoning: string[];
  suggestedRepairApproach: string;
  expectedVerificationSteps: string[];
}

export interface StrategyPlan {
  strategyId: string;
  scanId: string;
  projectKey: string;
  branch: string;
  generatedAt: string;
  generatedBy: "strategist";
  recommendationOnly: true;
  groups: StrategyGroup[];
  relationships: StrategyRelationship[];
  recommendations: StrategyRecommendation[];
}

export interface LedgerIssue extends SonarIssue {
  state: IssueState;
  risk?: RiskLevel;
  priority?: number;
  runId: string;
  attempt: number;
  lease?: { owner: AgentName; expiresAt: string };
  branchName?: string;
  pullRequestUrl?: string;
  updatedAt: string;
  lifecycle?: IssueLifecycle;
  observations?: IssueObservation[];
  failureReason?: string;
  skipReason?: string;
}

export interface Checkpoint<T = unknown> {
  schemaVersion: 1;
  runId: string;
  workflowId: string;
  step: string;
  state: T;
  savedAt: string;
}

export interface RunEvent {
  timestamp: string;
  runId: string;
  agent: AgentName;
  event: string;
  status: string;
  issueKey?: string;
  attempt?: number;
  details?: Record<string, unknown>;
}

export function issueIdentity(issue: Pick<SonarIssue, "issueKey" | "projectKey" | "rule" | "component" | "line" | "fingerprint">): string {
  return issue.issueKey || [issue.projectKey, issue.rule, issue.component, issue.line ?? "", issue.fingerprint].join(":");
}
