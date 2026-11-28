import type { Decision } from "./api";
import { count, hhmm } from "./format";

export interface Headline {
  experiment: number;
  experimentName?: string;
  /** What Spanlift or a person did, as one sentence with the verb first. */
  lead: string;
  /** What happened after it, if anything. */
  follow?: string;
  isAuto: boolean;
}

const who = (by: string) => (by === "you" ? "You" : by);

/** The latest pause and what followed it, in plain words. Accepts decisions in any order. */
export function headline(decisions: Decision[]): Headline | null {
  const sorted = [...decisions].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const act = [...sorted].reverse().find((d) => d.kind === "paused" || d.kind === "manual_pause");
  if (!act) return null;
  const isAuto = act.kind === "paused";
  const lead = isAuto
    ? `At ${hhmm(act.at)} Spanlift pulled the new code off ${count(act.users_moved)} users, on its own.`
    : `At ${hhmm(act.at)} ${act.by} pulled the new code off ${count(act.users_moved)} users.`;

  const next = sorted.find((d) => d.experiment === act.experiment && Date.parse(d.at) > Date.parse(act.at) && ["approved", "kept_paused", "resumed"].includes(d.kind));
  const follow = !next ? undefined
    : next.kind === "approved" ? `${who(next.by)} reviewed it and shipped it at ${hhmm(next.at)}.`
    : next.kind === "kept_paused" ? `${who(next.by)} kept it paused at ${hhmm(next.at)}.`
    : `${who(next.by)} resumed it at ${hhmm(next.at)}.`;

  return { experiment: act.experiment, experimentName: act.experiment_name, lead, follow, isAuto };
}
