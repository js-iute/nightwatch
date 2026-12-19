import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { NightlySchedule } from "../src/scheduler.js";
import { createRepairDelegation } from "../src/integrations/tirion.js";
import { writeMorningReport } from "../src/reporting/morning-report.js";

test("nightly schedule queues an epoch once and advances only on success", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nightwatch-schedule-"));
  const schedule = new NightlySchedule(join(dir, "schedule.json"), "nightly");
  assert.equal((await schedule.due(new Date("2025-01-01T01:00:00Z"))).due, true);
  assert.equal((await schedule.due(new Date("2025-01-01T02:00:00Z"))).due, false);
  await schedule.markSucceeded("2025-01-01");
  assert.equal((await schedule.due(new Date("2025-01-01T03:00:00Z"))).due, false);
  assert.equal((await schedule.due(new Date("2025-01-02T01:00:00Z"))).due, true);
});

test("Tirion delegation is scoped and has a stable idempotency key", () => {
  const delegation = createRepairDelegation({ issueKey: "AX-1", branch: "nightwatch/AX-1", baseBranch: "main", allowedPaths: ["src/a.ts"], forbiddenPaths: [".env", ".git"], task: "Fix the Sonar issue", requiredChecks: ["npm test"], timeoutMs: 60_000 });
  assert.equal(delegation.idempotencyKey, "nightwatch:AX-1:nightwatch/AX-1");
  assert.throws(() => createRepairDelegation({ ...delegation, branch: "main" }), /protected branch/);
});

test("morning report writes JSON and Markdown sections", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nightwatch-report-"));
  const issue = { issueKey: "AX-1", projectKey: "demo", rule: "js:S1", component: "src/a.ts", message: "fixed", severity: "MAJOR", type: "CODE_SMELL", status: "OPEN", fingerprint: "h", firstSeenAt: "2025-01-01", lastSeenAt: "2025-01-01", state: "verified" as const, runId: "run-1", attempt: 1, updatedAt: "2025-01-01" };
  const paths = await writeMorningReport(dir, { runId: "run-1", generatedAt: "2025-01-01", durationMs: 10, verified: [issue], failed: [], skipped: [], pendingApprovals: [] });
  assert.match(await readFile(paths.markdownPath, "utf8"), /Verified \(1\)/);
});
