import { assertSafeRepairBranch } from "../config.js";

export interface RepairDelegation {
  idempotencyKey: string;
  issueKey: string;
  branch: string;
  baseBranch: string;
  allowedPaths: string[];
  forbiddenPaths: string[];
  task: string;
  requiredChecks: string[];
  timeoutMs: number;
}

export interface TirionResult {
  status: "completed" | "failed" | "blocked";
  branch: string;
  changedFiles: string[];
  summary: string;
  tests?: string[];
}

export function createRepairDelegation(input: Omit<RepairDelegation, "idempotencyKey">): RepairDelegation {
  assertSafeRepairBranch(input.branch, input.baseBranch);
  if (input.allowedPaths.length === 0) throw new Error("A Tirion delegation must allow at least one path");
  if (input.allowedPaths.some((path) => path.startsWith("/") || path.includes(".."))) throw new Error("Delegation paths must be repository-relative");
  return { ...input, idempotencyKey: `nightwatch:${input.issueKey}:${input.branch}` };
}

export async function delegateToTirion(delegation: RepairDelegation, endpoint: string, token: string, fetcher: typeof fetch = fetch): Promise<TirionResult> {
  if (!endpoint.startsWith("https://")) throw new Error("Tirion endpoint must use HTTPS");
  const response = await fetcher(endpoint, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Idempotency-Key": delegation.idempotencyKey },
    body: JSON.stringify(delegation)
  });
  if (!response.ok) throw new Error(`Tirion delegation failed (${response.status})`);
  return await response.json() as TirionResult;
}
