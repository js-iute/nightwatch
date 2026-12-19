import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { LedgerIssue } from "../domain.js";

export interface MorningReport {
  runId: string;
  generatedAt: string;
  durationMs: number;
  verified: LedgerIssue[];
  failed: LedgerIssue[];
  skipped: LedgerIssue[];
  pendingApprovals: LedgerIssue[];
}

export async function writeMorningReport(runsDir: string, report: MorningReport): Promise<{ jsonPath: string; markdownPath: string }> {
  const directory = join(runsDir, report.runId);
  await mkdir(directory, { recursive: true });
  const jsonPath = join(directory, "morning-report.json");
  const markdownPath = join(directory, "morning-report.md");
  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  await writeFile(markdownPath, renderMarkdown(report), "utf8");
  return { jsonPath, markdownPath };
}

function renderMarkdown(report: MorningReport): string {
  const section = (title: string, issues: LedgerIssue[]) => `## ${title} (${issues.length})\n${issues.length ? issues.map((issue) => `- **${issue.issueKey}** — ${issue.message}`).join("\n") : "- None"}\n`;
  return `# Nightwatch morning report\n\n- Run: \`${report.runId}\`\n- Generated: ${report.generatedAt}\n- Duration: ${report.durationMs} ms\n\n${section("Verified", report.verified)}\n${section("Failed", report.failed)}\n${section("Skipped", report.skipped)}\n${section("Pending approvals", report.pendingApprovals)}`;
}
