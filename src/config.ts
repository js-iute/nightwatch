export interface NightwatchConfig {
  sonarHostUrl: string;
  sonarToken: string;
  sonarProjectKey: string;
  sonarOrganization: string;
  sonarDefaultBranch: string;
  runsDir: string;
  baseBranch: string;
  maxConcurrency: number;
  leaseMs: number;
  stepTimeoutMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): NightwatchConfig {
  const required = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`Missing required environment variable: ${name}`);
    return value;
  };
  const positiveInt = (name: string, fallback: number): number => {
    const raw = env[name];
    if (!raw) return fallback;
    const value = Number(raw);
    if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`);
    return value;
  };
  const baseBranch = env.NIGHTWATCH_BASE_BRANCH ?? "main";
  return {
    sonarHostUrl: env.SONAR_HOST_URL ?? "https://sonarcloud.io",
    sonarToken: required("SONAR_TOKEN"),
    sonarProjectKey: required("SONAR_PROJECT_KEY"),
    sonarOrganization: required("SONAR_ORGANIZATION"),
    sonarDefaultBranch: env.SONAR_DEFAULT_BRANCH ?? "main",
    runsDir: env.NIGHTWATCH_RUNS_DIR ?? "./runs",
    baseBranch,
    maxConcurrency: positiveInt("NIGHTWATCH_MAX_CONCURRENCY", 1),
    leaseMs: positiveInt("NIGHTWATCH_LEASE_MS", 900_000),
    stepTimeoutMs: positiveInt("NIGHTWATCH_STEP_TIMEOUT_MS", 1_800_000)
  };
}

export function assertSafeRepairBranch(branch: string, baseBranch: string): void {
  if (branch === "main" || branch === baseBranch) throw new Error(`Refusing to repair directly on protected branch ${branch}`);
  if (!/^nightwatch\/[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch)) throw new Error(`Invalid Nightwatch branch name: ${branch}`);
}
