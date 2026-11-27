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
  /** Failed requests before the pause. */
  requestErr: { ctrl: string; variant: string; blended: string };
  /** Users who hit at least one error, Flagsmith's own metric. */
  userErr: { ctrl: string; variant: string };
  /** Control latency over cache latency, per user. Above 1 means the cache is faster. */
  speedup: number;
  /** Flagsmith's probability at the moment Spanlift paused. */
  pauseRisk: number;
  /** Users moved back to the old code by the pause. */
  usersMoved: number;
}

export const run: RunData = runJson;

/** Story clock: the pause always lands at 03:12, the run is shown as a night. */
export const fmtClock = (minute: number): string => {
  const total = 3 * 60 + 12 - run.pauseMinute + Math.floor(minute);
  return String(Math.floor(total / 60)).padStart(2, "0") + ":" + String(total % 60).padStart(2, "0");
};

// a probability never rounds up to 100%, Flagsmith is never certain
export const pct = (x: number, isCompact = false): string => (x >= 0.995 ? (isCompact ? ">99%" : "over 99%") : `${Math.round(x * 100)}%`);

/** "20% faster" for small gains, "3.5 times faster" from 2x up. */
export const faster = (speedup: number): string =>
  speedup >= 2 ? `${speedup.toFixed(1)} times faster` : `${Math.round((1 - 1 / speedup) * 100)}% faster`;
