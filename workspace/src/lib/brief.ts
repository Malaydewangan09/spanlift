import type { Detail } from "./api";
import { count, hhmm, minutesBetween, pct } from "./format";

export interface Brief {
  title: string;
  body: string;
}

const speed = (cache: number | null | undefined, control: number | null | undefined): string | null => {
  if (cache == null || !control) return null;
  const lift = cache / control - 1;
  return `The new code is ${Math.abs(lift * 100).toFixed(0)}% ${lift < 0 ? "faster" : "slower"}.`;
};

/** Plain-language summary of what happened, built only from the controller's data. */
export function brief(d: Detail): Brief {
  const { experiment: e, arms, decisions, risk } = d;
  const paused = [...decisions].reverse().find((x) => x.kind === "paused");
  const lastCheck = [...decisions].reverse().find((x) => x.kind === "watching");
  const faster = speed(arms.cache?.latency_ms, arms.control?.latency_ms);
  const errors = arms.cache?.error_rate != null && arms.control?.error_rate != null
    ? `${pct(arms.cache.error_rate)} of its users hit an error, against ${pct(arms.control.error_rate)} on the old code`
    : "errors rose on the new code";

  if (e.status === "waiting" && paused) {
    const watched = e.started_at ? `for ${minutesBetween(e.started_at, paused.at)} minutes` : "";
    return {
      title: "While you slept",
      body: [
        `Spanlift watched ${e.name} ${watched}.`.replace("  ", " "),
        `At ${hhmm(paused.at)} Flagsmith was ${pct(paused.risk, 0)} sure the new code made things worse: ${errors}.`,
        `Spanlift paused it and moved ${count(paused.users_moved)} users back to the old code. Nobody was paged.`,
        faster,
        "It stays paused until you decide.",
      ].filter(Boolean).join(" "),
    };
  }
  if (e.status === "running") {
    return {
      title: "Spanlift is watching",
      body: lastCheck?.risk != null
        ? `Last check at ${hhmm(lastCheck.at)}: ${pct(risk ?? lastCheck.risk, 0)} chance errors rose. It pauses at ${pct(e.guardrail.threshold, 0)}.`
        : "Waiting for Flagsmith's first results. They refresh every 5 minutes at most.",
    };
  }
  if (e.status === "rolled_out") return { title: "Shipped", body: `The new code is Flagsmith's default for everyone. ${faster ?? ""}`.trim() };
  const manual = [...decisions].reverse().find((x) => x.kind === "manual_pause");
  if (e.status === "paused" && manual) {
    return { title: "Paused by hand", body: `${manual.by[0].toUpperCase()}${manual.by.slice(1)} paused it at ${hhmm(manual.at)} and moved ${count(manual.users_moved)} users back to the old code. Resume it once the fix is in.` };
  }
  if (e.status === "kept_paused") return { title: "Kept paused", body: "Everyone stays on the old code. Resume it once the fix is in." };
  if (e.status === "created") return { title: "Not started", body: "Start the experiment in Flagsmith and Spanlift begins watching." };
  return { title: "Paused", body: "Paused outside Spanlift. Resume it here or in Flagsmith." };
}
