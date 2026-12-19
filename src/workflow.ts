import { createWorkflowCheckpointer, FileWorkflowRunStore } from "@future-agi/omega-core";
import type { AgentWorkflowRunInput, AgentWorkflowRunOutput, WorkflowCheckpointer } from "@future-agi/omega-core";
import { createNightwatchApp, nightwatchWorkflow } from "./agents.js";
import { loadConfig, type NightwatchConfig } from "./config.js";
import { SonarCloudClient } from "./integrations/sonar-cloud.js";
import { IssueLedger } from "./persistence/ledger.js";
import { issueKeys, scanAndPersistIssues } from "./scout.js";
import { createStrategyPlan } from "./strategist.js";
import { join } from "node:path";

export interface NightwatchRunInput {
  runId: string;
  projectKey: string;
  branch: string;
  issueKeys?: string[];
}

export interface NightwatchRunOptions {
  sonarClient?: SonarCloudClient;
  ledger?: IssueLedger;
}

export function createSonarClient(config: NightwatchConfig): SonarCloudClient {
  return new SonarCloudClient({
    hostUrl: config.sonarHostUrl,
    token: config.sonarToken,
    organization: config.sonarOrganization
  });
}

export function createNightwatchCheckpointer(runsDir: string): WorkflowCheckpointer {
  return createWorkflowCheckpointer({
    store: new FileWorkflowRunStore(join(runsDir, "omega-workflows.json")),
    durability: "sync"
  });
}

/** Starts a run or continues the latest incomplete run for the same durable thread. */
export async function runNightwatch(input: NightwatchRunInput, runsDir: string, options: NightwatchRunOptions = {}): Promise<AgentWorkflowRunOutput> {
  const app = createNightwatchApp();
  const ledger = options.ledger ?? new IssueLedger(join(runsDir, "issues.json"));
  let discoveredIssueKeys = input.issueKeys ?? [];
  if (options.sonarClient) {
    const persisted = await scanAndPersistIssues({
      client: options.sonarClient,
      ledger,
      projectKey: input.projectKey,
      branch: input.branch,
      runId: input.runId
    });
    discoveredIssueKeys = [...new Set([...discoveredIssueKeys, ...issueKeys(persisted)])];
    const strategy = createStrategyPlan({ scanId: input.runId, projectKey: input.projectKey, branch: input.branch, issues: persisted });
    await ledger.saveStrategy(strategy);
  }
  const workflowInput: AgentWorkflowRunInput["input"] = {
    runId: input.runId,
    projectKey: input.projectKey,
    branch: input.branch,
    issueKeys: discoveredIssueKeys
  };
  return app.runWorkflow(nightwatchWorkflow, workflowInput, {
    threadId: input.runId,
    checkpointer: createNightwatchCheckpointer(runsDir),
    maxConcurrency: 1
  });
}

/** Explicit recovery entrypoint; Omega loads the newest durable checkpoint for the thread. */
export async function resumeNightwatch(input: NightwatchRunInput, runsDir: string, options: NightwatchRunOptions = {}): Promise<AgentWorkflowRunOutput> {
  return runNightwatch(input, runsDir, options);
}

/** Production entrypoint: secrets are read only by loadConfig from environment variables. */
export async function runConfiguredNightwatch(input: NightwatchRunInput, env: NodeJS.ProcessEnv = process.env): Promise<AgentWorkflowRunOutput> {
  const config = loadConfig(env);
  return runNightwatch(input, config.runsDir, {
    sonarClient: createSonarClient(config),
    ledger: new IssueLedger(join(config.runsDir, "issues.json"))
  });
}

export async function workflowState(runId: string, runsDir: string) {
  return createNightwatchApp().getWorkflowState(runId, { checkpointer: createNightwatchCheckpointer(runsDir) });
}
