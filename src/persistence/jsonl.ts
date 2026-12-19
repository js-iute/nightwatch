import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Checkpoint, RunEvent } from "../domain.js";

export async function appendJsonLine<T>(path: string, value: T): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify(value)}\n`, "utf8");
}

export async function readJsonLines<T>(path: string): Promise<T[]> {
  try {
    const content = await readFile(path, "utf8");
    return content.split("\n").filter(Boolean).map((line) => JSON.parse(line) as T);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export class RunLogger {
  public constructor(private readonly runsDir: string) {}

  public async event(event: RunEvent): Promise<void> {
    await appendJsonLine(join(this.runsDir, event.runId, "events.jsonl"), redact(event));
  }
}

export class CheckpointStore {
  public constructor(private readonly runsDir: string) {}

  public async save<T>(checkpoint: Checkpoint<T>): Promise<void> {
    const directory = join(this.runsDir, checkpoint.runId, "checkpoints");
    const target = join(directory, `${checkpoint.savedAt.replaceAll(":", "-")}.json`);
    const temporary = `${target}.tmp`;
    await mkdir(directory, { recursive: true });
    await writeFile(temporary, `${JSON.stringify(checkpoint, null, 2)}\n`, "utf8");
    await rename(temporary, target);
    await writeFile(join(directory, "latest.json"), `${JSON.stringify(checkpoint, null, 2)}\n`, "utf8");
  }

  public async latest<T>(runId: string): Promise<Checkpoint<T> | undefined> {
    try {
      return JSON.parse(await readFile(join(this.runsDir, runId, "checkpoints", "latest.json"), "utf8")) as Checkpoint<T>;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }
}

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => {
    if (/token|authorization|password|secret|api[-_]?key/i.test(key)) return [key, "[REDACTED]"];
    return [key, redact(child)];
  }));
}
