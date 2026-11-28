import decisions from "./decisions.json";
import detail1 from "./detail-1.json";
import experiments from "./experiments.json";
import pipeline from "./pipeline.json";
import settings from "./settings.json";

/** Run 8's real controller responses, captured 28 Nov 2026 and scrubbed of the Flagsmith environment key. */
const READS: Record<string, unknown> = {
  experiments,
  "experiments/1": detail1,
  decisions,
  settings,
  pipeline,
};

export function replayRead(path: string): unknown {
  const key = path.split("?")[0];
  if (key in READS) return structuredClone(READS[key]);
  if (key === "experiments/1/guardrail") return structuredClone((detail1 as { experiment: { guardrail: unknown } }).experiment.guardrail);
  throw new Error("This replay only holds run 8's recorded data.");
}
