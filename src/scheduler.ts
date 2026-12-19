import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export interface ScheduleState {
  scheduleId: string;
  lastRunAt?: string;
  queuedEpoch?: string;
}

export class NightlySchedule {
  public constructor(private readonly filePath: string, private readonly scheduleId: string) {}

  public async due(now = new Date()): Promise<{ due: boolean; epoch: string }> {
    const state = await this.read();
    const epoch = now.toISOString().slice(0, 10);
    if (state.lastRunAt?.slice(0, 10) === epoch || state.queuedEpoch === epoch) return { due: false, epoch };
    await this.write({ ...state, scheduleId: this.scheduleId, queuedEpoch: epoch });
    return { due: true, epoch };
  }

  public async markSucceeded(epoch: string): Promise<void> {
    const state = await this.read();
    if (state.queuedEpoch !== epoch) throw new Error(`Cannot complete unqueued schedule epoch ${epoch}`);
    await this.write({ scheduleId: this.scheduleId, lastRunAt: new Date(`${epoch}T00:00:00.000Z`).toISOString() });
  }

  private async read(): Promise<ScheduleState> {
    try { return JSON.parse(await readFile(this.filePath, "utf8")) as ScheduleState; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return { scheduleId: this.scheduleId }; throw error; }
  }

  private async write(value: ScheduleState): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.tmp`;
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    await rename(temporary, this.filePath);
  }
}
