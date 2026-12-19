import { agent, createOmega } from "@future-agi/omega-sdk";
import { agentStep, defineWorkflow, inputStep, outputStep } from "@future-agi/omega-core";

export const scout = agent({
  id: "scout",
  name: "Scout",
  description: "Discovers and normalizes SonarQube Cloud issues without modifying source code.",
  instructions: "Find open SonarQube issues in the assigned project and branch. Return normalized issue records and never edit code.",
  model: "echo",
  tools: []
});

export const strategist = agent({
  id: "strategist",
  name: "Strategist",
  description: "Prioritizes SonarQube issues and assesses remediation risk.",
  instructions: "Rank the supplied issues by impact, effort, and confidence. Classify each repair as low, medium, or high risk and provide acceptance criteria.",
  model: "echo",
  tools: []
});

export const repairEngineer = agent({
  id: "repair-engineer",
  name: "Repair Engineer",
  description: "Prepares narrowly scoped code repair delegations for Tirion.",
  instructions: "Create a bounded repair brief for Tirion. Specify allowed paths, forbidden scope, tests, timeout, and idempotency key. Never merge or modify main.",
  model: "echo",
  tools: [],
  handoffs: ["inspector"]
});

export const inspector = agent({
  id: "inspector",
  name: "Inspector",
  description: "Runs tests and verifies SonarQube results before approval.",
  instructions: "Inspect only the proposed branch. Run required checks, poll SonarQube analysis, and return evidence. Mark success only when all acceptance criteria pass.",
  model: "echo",
  tools: []
});

export const nightwatchAgents = [scout, strategist, repairEngineer, inspector] as const;

export function createNightwatchApp() {
  return createOmega({ agents: [...nightwatchAgents], defaultAgent: "scout" });
}

export const nightwatchWorkflow = defineWorkflow({
  id: "nightwatch-remediation",
  name: "Nightwatch remediation",
  steps: [
    inputStep("input"),
    agentStep("scout", scout),
    agentStep("strategist", strategist),
    agentStep("repair-engineer", repairEngineer),
    agentStep("inspector", inspector),
    outputStep("output")
  ]
});
