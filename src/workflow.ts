import { createWorkflowCheckpointer, FileWorkflowRunStore } from "@future-agi/omega-core";
import type { AgentWorkflowRunInput, AgentWorkflowRunOutput, WorkflowCheckpointer } from "@future-agi/omega-core";
import { createNightwatchApp, nightwatchWorkflow } from "./agents.js";
import { join } from "node:path";

export interface NightwatchRunInput {
  runId: string;
  projectKey: string;
  branch: string;
  issueKeys?: string[];
}

export function createNightwatchCheckpointer(runsDir: string): WorkflowCheckpointer {
  return createWorkflowCheckpointer({
    store: new FileWorkflowRunStore(join(runsDir, "omega-workflows.json")),
    durability: "sync"
  });
}

/** Starts a run or continues the latest incomplete run for the same durable thread. */
export async function runNightwatch(input: NightwatchRunInput, runsDir: string): Promise<AgentWorkflowRunOutput> {
  const app = createNightwatchApp();
  const workflowInput: AgentWorkflowRunInput["input"] = {
    runId: input.runId,
    projectKey: input.projectKey,
    branch: input.branch,
    issueKeys: input.issueKeys ?? []
  };
  return app.runWorkflow(nightwatchWorkflow, workflowInput, {
    threadId: input.runId,
    checkpointer: createNightwatchCheckpointer(runsDir),
    maxConcurrency: 1
  });
}

/** Explicit recovery entrypoint; Omega loads the newest durable checkpoint for the thread. */
export async function resumeNightwatch(input: NightwatchRunInput, runsDir: string): Promise<AgentWorkflowRunOutput> {
  return runNightwatch(input, runsDir);
}

export async function workflowState(runId: string, runsDir: string) {
  return createNightwatchApp().getWorkflowState(runId, { checkpointer: createNightwatchCheckpointer(runsDir) });
}
