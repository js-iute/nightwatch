import type {
  RiskLevel,
  SonarIssue,
  StrategyEvidence,
  StrategyGroup,
  StrategyPlan,
  StrategyRecommendation,
  StrategyRelationship
} from "./domain.js";

export interface StrategistInput {
  scanId: string;
  projectKey: string;
  branch: string;
  issues: SonarIssue[];
  generatedAt?: string;
}

const severityScores: Record<string, number> = { BLOCKER: 5, CRITICAL: 4, MAJOR: 3, MINOR: 2, INFO: 1 };
const typeScores: Record<string, number> = { VULNERABILITY: 5, SECURITY_HOTSPOT: 4, BUG: 4, CODE_SMELL: 3 };

export function createStrategyPlan(input: StrategistInput): StrategyPlan {
  const groups = buildGroups(input.issues);
  const groupByIssue = new Map(groups.flatMap((group) => group.issueKeys.map((key) => [key, group.groupId] as const)));
  const recommendations = input.issues
    .map((issue) => buildRecommendation(issue, groupByIssue.get(issue.issueKey)))
    .sort((left, right) => right.priority - left.priority || left.issueKey.localeCompare(right.issueKey));
  return {
    strategyId: `${input.scanId}:strategist-v1`,
    scanId: input.scanId,
    projectKey: input.projectKey,
    branch: input.branch,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    generatedBy: "strategist",
    recommendationOnly: true,
    groups,
    relationships: buildRelationships(input.issues),
    recommendations
  };
}

function buildRecommendation(issue: SonarIssue, groupId: string | undefined): StrategyRecommendation {
  const severity = issue.severity.toUpperCase();
  const type = issue.type.toUpperCase();
  const severityScore = severityScores[severity] ?? 0;
  const typeScore = typeScores[type] ?? 1;
  const locationScore = locationImpact(issue.component, issue.line);
  const impactScore = Math.min(10, severityScore + typeScore + locationScore);
  const priority = severityScore * 100 + typeScore * 10 + impactScore;
  const risk = riskFor(issue, severity, type);
  const evidence: StrategyEvidence[] = [
    { source: "sonarqube", fact: `Issue key: ${issue.issueKey}` },
    { source: "sonarqube", fact: `Severity: ${issue.severity}` },
    { source: "sonarqube", fact: `Type: ${issue.type}` },
    { source: "sonarqube", fact: `Rule: ${issue.rule}` },
    { source: "sonarqube", fact: `Component: ${issue.component}` },
    { source: "sonarqube", fact: `Message: ${issue.message}` },
    { source: "derived", fact: `Estimated impact score: ${impactScore}/10 from severity, type, and location heuristics` }
  ];
  if (issue.line === undefined) evidence.push({ source: "derived", fact: "Code line is unavailable; location-specific planning is limited" });
  return {
    issueKey: issue.issueKey,
    ...(groupId === undefined ? {} : { groupId }),
    priority,
    risk,
    evidence,
    reasoning: [
      `Prioritized from SonarQube severity ${issue.severity}, issue type ${issue.type}, and component location.`,
      `Risk is classified as ${risk} by deterministic severity and issue-type rules; this is a recommendation, not a verified remediation assessment.`
    ],
    suggestedRepairApproach: approachFor(issue, type),
    expectedVerificationSteps: [
      "Inspect the cited component and rule before editing.",
      "Apply the smallest scoped change that addresses the reported issue.",
      "Run the repository checks relevant to the changed component.",
      "Re-run SonarQube analysis and confirm this issue key's status; no verification is claimed by this plan."
    ]
  };
}

function buildGroups(issues: SonarIssue[]): StrategyGroup[] {
  const grouped = new Map<string, SonarIssue[]>();
  for (const issue of issues) grouped.set(issue.component, [...(grouped.get(issue.component) ?? []), issue]);
  return [...grouped.entries()]
    .filter(([, members]) => members.length > 1)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([component, members]) => ({ groupId: `component:${component}`, issueKeys: members.map((issue) => issue.issueKey).sort(), basis: `Same SonarQube component: ${component}` }));
}

function buildRelationships(issues: SonarIssue[]): StrategyRelationship[] {
  const relationships: StrategyRelationship[] = [];
  for (let index = 0; index < issues.length; index += 1) {
    for (let nextIndex = index + 1; nextIndex < issues.length; nextIndex += 1) {
      const left = issues[index];
      const right = issues[nextIndex];
      if (!left || !right || left.component !== right.component) continue;
      if (left.rule === right.rule) relationships.push(relationship(left, right, "dependency", "Same component and rule suggest shared remediation coordination."));
      if (left.line !== undefined && right.line !== undefined && Math.abs(left.line - right.line) <= 2) relationships.push(relationship(left, right, "potential_conflict", "Same component with nearby lines may require sequencing and conflict review."));
    }
  }
  return relationships;
}

function relationship(left: SonarIssue, right: SonarIssue, kind: StrategyRelationship["kind"], evidence: string): StrategyRelationship {
  return { fromIssueKey: left.issueKey, toIssueKey: right.issueKey, kind, evidence };
}

function riskFor(issue: SonarIssue, severity: string, type: string): RiskLevel {
  if (severity === "BLOCKER" || severity === "CRITICAL" || type === "VULNERABILITY" || type === "SECURITY_HOTSPOT") return "high";
  if (severity === "MAJOR" || type === "BUG") return "medium";
  return issue.component.length === 0 || issue.rule.length === 0 ? "medium" : "low";
}

function locationImpact(component: string, line: number | undefined): number {
  const pathScore = component.startsWith("src/") ? 3 : component.includes("test") ? 1 : component.length > 0 ? 2 : 0;
  return pathScore + (line === undefined ? 0 : 1);
}

function approachFor(issue: SonarIssue, type: string): string {
  if (type === "VULNERABILITY" || type === "SECURITY_HOTSPOT") return `Review ${issue.rule} at ${issue.component} and design the narrowest security-focused remediation supported by the SonarQube evidence.`;
  if (type === "BUG") return `Inspect ${issue.component} at the reported rule and reproduce the reported behavior before proposing a targeted correction.`;
  return `Inspect ${issue.component} and the reported ${issue.rule} finding, then propose a narrowly scoped maintainability correction.`;
}

