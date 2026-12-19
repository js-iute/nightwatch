import assert from "node:assert/strict";
import test from "node:test";
import { createNightwatchApp, nightwatchAgents, nightwatchWorkflow } from "../src/agents.js";
import { SonarCloudClient } from "../src/integrations/sonar-cloud.js";
import { runNightwatch, workflowState } from "../src/workflow.js";
import { scanAndPersistIssues } from "../src/scout.js";
import { createStrategyPlan } from "../src/strategist.js";
import { IssueLedger } from "../src/persistence/ledger.js";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("Nightwatch defines four distinct Omega agents and a workflow", () => {
  assert.equal(nightwatchAgents.length, 4);
  assert.ok(nightwatchWorkflow);
  const app = createNightwatchApp();
  assert.equal(app.getAgent("scout").id, "scout");
  assert.equal(app.getAgent("strategist").id, "strategist");
  assert.equal(app.getAgent("repair-engineer").id, "repair-engineer");
  assert.equal(app.getAgent("inspector").id, "inspector");
});

test("workflow persists a durable state for its thread", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nightwatch-workflow-"));
  process.env.OMEGA_HOME = dir;
  const result = await runNightwatch({ runId: "run-workflow", projectKey: "demo", branch: "nightwatch/test" }, dir);
  assert.equal(result.status, "succeeded");
  assert.ok(await workflowState("run-workflow", dir));
});

test("Sonar client paginates and normalizes issues", async () => {
  const calls: string[] = [];
  const client = new SonarCloudClient({
    hostUrl: "https://sonarcloud.io",
    token: "test-token",
    fetcher: async (input) => {
      calls.push(String(input));
      const page = new URL(String(input)).searchParams.get("p");
      return new Response(JSON.stringify(page === "1"
        ? { total: 2, issues: [{ key: "AX-1", project: "demo", rule: "js:S1", component: "src/a.ts", message: "one", severity: "MAJOR", type: "CODE_SMELL", status: "OPEN", hash: "h1" }] }
        : { total: 2, issues: [{ key: "AX-2", project: "demo", rule: "js:S2", component: "src/b.ts", message: "two", severity: "MINOR", type: "BUG", status: "OPEN" }] }))
    }
  });
  const issues = await client.searchOpenIssues("demo", "nightwatch/test", 1);
  assert.deepEqual(issues.map((item) => item.issueKey), ["AX-1", "AX-2"]);
  assert.equal(calls.length, 2);
  assert.equal(issues[1]?.fingerprint, "src/b.ts::js:S2:two");
});

test("Scout persists a successful live scan into the ledger before workflow execution", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nightwatch-scout-"));
  const ledger = new IssueLedger(join(dir, "issues.json"));
  const client = new SonarCloudClient({
    hostUrl: "https://sonarcloud.io",
    token: "test-token",
    organization: "test-org",
    fetcher: async (input) => {
      const url = new URL(String(input));
      assert.equal(url.searchParams.get("organization"), "test-org");
      return new Response(JSON.stringify({ total: 1, issues: [{ key: "AX-9", project: "demo", rule: "js:S9", component: "src/c.ts", message: "three", severity: "BLOCKER", type: "VULNERABILITY", status: "OPEN" }] }));
    }
  });

  const result = await runNightwatch({ runId: "run-scout", projectKey: "demo", branch: "nightwatch/test" }, dir, { sonarClient: client, ledger });
  assert.equal(result.status, "succeeded");
  assert.deepEqual(ledger.values().map((issue) => issue.issueKey), ["AX-9"]);
  assert.equal(ledger.values()[0]?.state, "discovered");
  assert.match(await readFile(join(dir, "issues.json"), "utf8"), /AX-9/);
  assert.equal(ledger.strategiesList()[0]?.scanId, "run-scout");
  assert.equal(ledger.strategiesList()[0]?.recommendationOnly, true);
  const reloaded = new IssueLedger(join(dir, "issues.json"));
  await reloaded.load();
  assert.equal(reloaded.strategiesList()[0]?.scanId, "run-scout");
});

test("Strategist prioritizes high-risk issues and keeps facts separate from recommendations", () => {
  const plan = createStrategyPlan({
    scanId: "scan-strategy",
    projectKey: "demo",
    branch: "main",
    generatedAt: "2025-01-01T00:00:00.000Z",
    issues: [
      { issueKey: "LOW", projectKey: "demo", rule: "js:S1", component: "test/a.ts", line: 20, message: "style", severity: "MINOR", type: "CODE_SMELL", status: "OPEN", fingerprint: "low", firstSeenAt: "x", lastSeenAt: "x" },
      { issueKey: "HIGH", projectKey: "demo", rule: "js:S2", component: "src/a.ts", line: 10, message: "unsafe", severity: "CRITICAL", type: "VULNERABILITY", status: "OPEN", fingerprint: "high", firstSeenAt: "x", lastSeenAt: "x" }
    ]
  });
  assert.deepEqual(plan.recommendations.map((recommendation) => recommendation.issueKey), ["HIGH", "LOW"]);
  assert.equal(plan.recommendations[0]?.risk, "high");
  assert.equal(plan.recommendations[0]?.evidence.some((item) => item.source === "sonarqube" && item.fact.includes("CRITICAL")), true);
  assert.equal(plan.recommendations[0]?.evidence.some((item) => item.source === "derived"), true);
  assert.equal(plan.recommendationOnly, true);
});

test("Strategist groups related issues and reports dependency and conflict candidates", () => {
  const issue = (key: string, line: number, rule: string) => ({ issueKey: key, projectKey: "demo", rule, component: "src/shared.ts", line, message: key, severity: "MAJOR", type: "BUG", status: "OPEN", fingerprint: key, firstSeenAt: "x", lastSeenAt: "x" });
  const plan = createStrategyPlan({ scanId: "scan-relations", projectKey: "demo", branch: "main", issues: [issue("A", 10, "js:S1"), issue("B", 11, "js:S1"), issue("C", 40, "js:S2")] });
  assert.equal(plan.groups[0]?.issueKeys.length, 3);
  assert.equal(plan.relationships.some((relationship) => relationship.kind === "dependency" && relationship.fromIssueKey === "A" && relationship.toIssueKey === "B"), true);
  assert.equal(plan.relationships.some((relationship) => relationship.kind === "potential_conflict"), true);
  assert.deepEqual(new Set(plan.recommendations.map((recommendation) => recommendation.issueKey)), new Set(["A", "B", "C"]));
});

test("Strategist handles missing location data without inventing a fix", () => {
  const plan = createStrategyPlan({ scanId: "scan-missing", projectKey: "demo", branch: "main", issues: [{ issueKey: "MISSING", projectKey: "demo", rule: "js:S3", component: "src/missing.ts", message: "reported finding", severity: "MAJOR", type: "CODE_SMELL", status: "OPEN", fingerprint: "missing", firstSeenAt: "x", lastSeenAt: "x" }] });
  const recommendation = plan.recommendations[0];
  assert.ok(recommendation);
  assert.equal(recommendation.evidence.some((item) => item.fact.includes("line is unavailable")), true);
  assert.match(recommendation.suggestedRepairApproach, /Inspect/);
  assert.doesNotMatch(recommendation.suggestedRepairApproach, /fix the vulnerability|verified|resolved/i);
});

test("Sonar client returns an empty scan without issuing extra pages", async () => {
  let calls = 0;
  const client = new SonarCloudClient({
    hostUrl: "https://sonarcloud.io",
    token: "test-token",
    fetcher: async () => {
      calls += 1;
      return new Response(JSON.stringify({ total: 0, issues: [] }));
    }
  });

  assert.deepEqual(await client.searchOpenIssues("demo", "main", 50), []);
  assert.equal(calls, 1);
});

test("Sonar client retries transient API failures and reports exhausted failures safely", async () => {
  let calls = 0;
  const client = new SonarCloudClient({
    hostUrl: "https://sonarcloud.io",
    token: "secret-token",
    maxAttempts: 2,
    retryDelayMs: 0,
    fetcher: async () => {
      calls += 1;
      return new Response("unavailable", { status: 503 });
    }
  });

  await assert.rejects(() => client.searchOpenIssues("demo", "main"), /exhausted retries/);
  assert.equal(calls, 2);
});

test("Sonar client honors Retry-After on HTTP 429", async () => {
  let calls = 0;
  const client = new SonarCloudClient({
    hostUrl: "https://sonarcloud.io",
    token: "test-token",
    maxAttempts: 2,
    retryDelayMs: 0,
    fetcher: async () => {
      calls += 1;
      return calls === 1
        ? new Response("rate limited", { status: 429, headers: { "retry-after": "0" } })
        : new Response(JSON.stringify({ total: 0, issues: [] }));
    }
  });

  assert.deepEqual(await client.searchOpenIssues("demo", "main"), []);
  assert.equal(calls, 2);
});

test("Sonar client rejects malformed API responses without retrying them", async () => {
  let calls = 0;
  const client = new SonarCloudClient({
    hostUrl: "https://sonarcloud.io",
    token: "test-token",
    maxAttempts: 3,
    retryDelayMs: 0,
    fetcher: async () => {
      calls += 1;
      return new Response(JSON.stringify({ total: 1, issues: [{ key: "missing-fields" }] }));
    }
  });

  await assert.rejects(() => client.searchOpenIssues("demo", "main"), /response malformed/);
  assert.equal(calls, 1);
});

test("failed scans are recorded without resolving the prior issue set", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nightwatch-failed-scan-"));
  const ledger = new IssueLedger(join(dir, "issues.json"));
  const client = new SonarCloudClient({
    hostUrl: "https://sonarcloud.io",
    token: "test-token",
    maxAttempts: 1,
    fetcher: async () => new Response("down", { status: 503 })
  });

  await assert.rejects(() => scanAndPersistIssues({ client, ledger, projectKey: "demo", branch: "main", runId: "run-failed", scanId: "scan-failed", now: () => "2025-01-01T00:00:00.000Z" }), /exhausted retries/);
  assert.deepEqual(ledger.scansList(), [{ scanId: "scan-failed", runId: "run-failed", timestamp: "2025-01-01T00:00:00.000Z", projectKey: "demo", branch: "main", issueCount: 0, outcome: "failed" }]);
  assert.deepEqual(ledger.values(), []);
});

test("ledger retains scan history and classifies issue lifecycle changes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nightwatch-history-"));
  const ledger = new IssueLedger(join(dir, "issues.json"));
  const responses = [
    { total: 1, issues: [{ key: "AX-1", project: "demo", rule: "js:S1", component: "src/a.ts", message: "one", severity: "MAJOR", type: "CODE_SMELL", status: "OPEN", hash: "h1" }] },
    { total: 1, issues: [{ key: "AX-1", project: "demo", rule: "js:S1", component: "src/a.ts", message: "changed", severity: "CRITICAL", type: "CODE_SMELL", status: "OPEN", hash: "h2" }] },
    { total: 0, issues: [] },
    { total: 1, issues: [{ key: "AX-1", project: "demo", rule: "js:S1", component: "src/a.ts", message: "changed", severity: "CRITICAL", type: "CODE_SMELL", status: "OPEN", hash: "h2" }] },
    { total: 1, issues: [{ key: "AX-1", project: "demo", rule: "js:S1", component: "src/a.ts", message: "changed", severity: "CRITICAL", type: "CODE_SMELL", status: "OPEN", hash: "h2" }] }
  ];
  const client = new SonarCloudClient({
    hostUrl: "https://sonarcloud.io",
    token: "test-token",
    fetcher: async () => new Response(JSON.stringify(responses.shift()))
  });
  const scan = (scanId: string, timestamp: string) => scanAndPersistIssues({ client, ledger, projectKey: "demo", branch: "nightwatch/test", runId: `run-${scanId}`, scanId, now: () => timestamp });

  await scan("scan-1", "2025-01-01T00:00:00.000Z");
  await scan("scan-2", "2025-01-02T00:00:00.000Z");
  await scan("scan-3", "2025-01-03T00:00:00.000Z");
  await scan("scan-4", "2025-01-04T00:00:00.000Z");
  await scan("scan-4", "2025-01-05T00:00:00.000Z");

  const issue = ledger.values()[0];
  assert.ok(issue);
  assert.deepEqual(issue.observations?.map((observation) => observation.lifecycle), ["new", "changed", "resolved", "reopened"]);
  assert.equal(issue.lifecycle, "reopened");
  assert.equal(issue.firstSeenAt, "2025-01-01T00:00:00.000Z");
  assert.equal(issue.observations?.length, 4);
  assert.deepEqual(ledger.scansList().map((scanRecord) => scanRecord.scanId), ["scan-1", "scan-2", "scan-3", "scan-4"]);

  const reloaded = new IssueLedger(join(dir, "issues.json"));
  await reloaded.load();
  assert.equal(reloaded.values()[0]?.observations?.length, 4);
  assert.equal(reloaded.scansList().length, 4);
});
