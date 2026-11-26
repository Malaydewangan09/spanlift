import runJson from "./run.json";

/** Placeholder shaped like the day 3 export. Replace run.json with run 1 and run 2 numbers before publishing. */
export interface RunData {
  runMinutes: number;
  pauseMinute: number;
  /** Users in [control, variant]. */
  perArm: number[];
  /** Per-minute share of users who saw an error, index 0..runMinutes. */
  ctrlErrShare: number[];
  varErrShare: number[];
  /** Per-minute average latency in ms, index 0..runMinutes. */
  ctrlLatency: number[];
  varLatency: number[];
  /** Flagsmith's probability that errors rose, at the given run minute. */
  snapshots: { minute: number; risk: number }[];
  requestErr: { ctrl: string; variant: string; blended: string };
  run2: { varLatency: string; err: string; win: string };
}

export const run: RunData = runJson;
