import runJson from "./run.json";

/** Placeholder until runs/to-site.mjs writes run.json from the guardrail run. */
export interface RunData {
  runMinutes: number;
  pauseMinute: number;
  /** Users in [control, variant]. */
  perArm: number[];
  /** Share of the arm's users who have seen an error by each minute, cumulative, index 0..runMinutes. */
  ctrlErrShare: number[];
  varErrShare: number[];
  /** Flagsmith's probability that errors rose, at the given run minute. */
  snapshots: { minute: number; risk: number }[];
  requestErr: { ctrl: string; variant: string; blended: string };
  run2: { varLatency: string; err: string; win: string };
}

export const run: RunData = runJson;
