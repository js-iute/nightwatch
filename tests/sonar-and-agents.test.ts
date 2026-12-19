import assert from "node:assert/strict";
import test from "node:test";
import { createNightwatchApp, nightwatchAgents, nightwatchWorkflow } from "../src/agents.js";
import { SonarCloudClient } from "../src/integrations/sonar-cloud.js";
import { runNightwatch, workflowState } from "../src/workflow.js";
import { mkdtemp } from "node:fs/promises";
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
