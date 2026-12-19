# Nightwatch

Nightwatch is an autonomous technical-debt remediation crew for the WeMakeDevs × Sonar × Future AGI Night Shift hackathon. It discovers SonarQube Cloud issues, prioritizes repair risk, delegates scoped code changes to Tirion, and verifies the result before requesting human approval.

## Status

The repository currently contains the Foundation milestone:

- required Future AGI Omega packages pinned at `1.5.0`
- environment validation and protected-branch checks
- idempotent issue ledger with leases and atomic persistence
- timestamped JSONL run logging with secret redaction
- durable checkpoint files with atomic writes
- automated Foundation tests

The four-agent workflow, SonarQube Cloud adapter, Tirion adapter, isolated Git worktrees, and morning report are the next implementation milestones.

## Safety guarantees

- Nightwatch refuses to repair directly on `main` or the configured base branch.
- Repair branches must use the `nightwatch/<issue>` namespace.
- Every repair is expected to remain pending human approval after verification; no auto-merge is planned.
- Runtime logs redact values whose keys resemble tokens, credentials, passwords, secrets, or API keys.
- Resumed work uses the issue ledger and checkpoint state to avoid repeating completed steps.
- Runtime output under `runs/` is ignored by Git except for `runs/.gitkeep`.

## Requirements

- Node.js `>=22.18.0`
- npm
- SonarQube Cloud credentials for a live run
- Tirion integration credentials/configuration for repair delegation

## Setup

```bash
cp .env.example .env
npm install
npm run check
```

The required runtime dependencies are only:

- `@future-agi/omega-core`
- `@future-agi/omega-sdk`
- `@future-agi/omega-memory`

Nightwatch does not use packages from the `@omega` scope.

## Configuration

See `.env.example`. A live run requires `SONAR_TOKEN`, `SONAR_PROJECT_KEY`, and `SONAR_ORGANIZATION`. Never commit `.env`, tokens, or generated `runs/` data.

## Planned workflow

```text
Scout → Strategist → Repair Engineer/Tirion → Inspector → pending human approval
```

The workflow will checkpoint after each superstep. If the process terminates unexpectedly, Nightwatch will resume from the latest checkpoint, reconcile expired leases, and retry only the interrupted idempotent step.

## Sources

The design follows the official Omega repository patterns:

- [Cookbook 39: crash-safe workflow](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/39-crash-safe-workflow/index.mjs)
- [Cookbook 41: nightly scheduled agent](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/41-nightly-scheduled-agent/index.mjs)
- [Cookbook 52: supervised CLI subagents](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/52-supervise-cli-subagents/index.mjs)
- [Omega checkpoint guide](https://github.com/future-agi/omega/blob/main/docs/public-docs/how-to/workflows/save-checkpoints-to-your-own-store.md)
