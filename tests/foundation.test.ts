import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { assertSafeRepairBranch, loadConfig } from "../src/config.js";
import { issueIdentity, type SonarIssue } from "../src/domain.js";
import { CheckpointStore, RunLogger } from "../src/persistence/jsonl.js";
import { IssueLedger } from "../src/persistence/ledger.js";

const issue = (key = "AX-1"): SonarIssue => ({ issueKey: key, projectKey: "demo", rule: "typescript:S123", component: "src/app.ts", line: 10, message: "Fix this", severity: "MAJOR", type: "CODE_SMELL", status: "OPEN", fingerprint: `${key}-fingerprint`, firstSeenAt: "2025-01-01T00:00:00.000Z", lastSeenAt: "2025-01-01T00:00:00.000Z" });

test("ledger upsert is idempotent and claim blocks an active competing lease", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nightwatch-ledger-"));
  const ledger = new IssueLedger(join(dir, "issues.json"));
  await ledger.load();
  const first = await ledger.upsert(issue(), "run-1");
  const second = await ledger.upsert(issue(), "run-2");
  assert.equal(ledger.values().length, 1);
  assert.equal(second.issueKey, first.issueKey);
  await ledger.claim(issueIdentity(issue()), "repair-engineer", "run-2", 60_000);
  await assert.rejects(() => ledger.claim(issueIdentity(issue()), "inspector", "run-2", 60_000), /leased by repair-engineer/);
});

test("checkpoint is atomically persisted and resumable", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nightwatch-checkpoint-"));
  const store = new CheckpointStore(dir);
  await store.save({ schemaVersion: 1, runId: "run-1", workflowId: "nightly", step: "scout", state: { done: ["AX-1"] }, savedAt: "2025-01-01T00:00:00.000Z" });
  assert.deepEqual((await store.latest("run-1"))?.state, { done: ["AX-1"] });
});

test("run logger redacts credentials in JSONL", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nightwatch-log-"));
  await new RunLogger(dir).event({ timestamp: "2025-01-01T00:00:00.000Z", runId: "run-1", agent: "system", event: "test", status: "ok", details: { sonarToken: "do-not-write" } });
  const log = await readFile(join(dir, "run-1", "events.jsonl"), "utf8");
  assert.match(log, /REDACTED/);
  assert.doesNotMatch(log, /do-not-write/);
});

test("configuration refuses missing secrets and protects main", () => {
  assert.throws(() => loadConfig({ SONAR_PROJECT_KEY: "demo", SONAR_ORGANIZATION: "org" }), /SONAR_TOKEN/);
  assert.throws(() => assertSafeRepairBranch("main", "main"), /protected branch/);
  assert.doesNotThrow(() => assertSafeRepairBranch("nightwatch\/AX-1", "main"));
});
