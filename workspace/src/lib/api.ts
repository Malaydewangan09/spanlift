export type Status = "created" | "running" | "paused" | "waiting" | "rolled_out" | "kept_paused" | "completed";
export type DecisionKind = "watching" | "paused" | "manual_pause" | "resumed" | "approved" | "kept_paused" | "guardrail_changed" | "notified";

export interface Guardrail {
  metric: string;
  /** Flagsmith probability that errors rose, 0.5..0.999, at which Spanlift pauses. */
  threshold: number;
  /** Users per group before Spanlift acts, at least 50. */
  min_sample: number;
}

export interface Experiment {
  id: number;
  name: string;
  feature: string;
  status: Status;
  guardrail: Guardrail;
  started_at: string | null;
  updated_at: string;
  /** When the controller checks Flagsmith next. Only for running experiments. */
  next_check_at?: string | null;
  /** Latest chance that errors rose, null before results. */
  risk?: number | null;
  /** Users per group at the latest check. */
  users?: { cache: number; control: number } | null;
  verdict?: Verdict | null;
}

export interface Verdict {
  metric: string;
  winner: "control" | "cache" | null;
  chance: number | null;
}

export interface Arm {
  n: number;
  /** Share of users with at least one error, Flagsmith's per-identity metric. Null before results exist. */
  error_rate: number | null;
  error_ci?: [number, number];
  latency_ms: number | null;
}

export interface Decision {
  experiment: number;
  experiment_name?: string;
  at: string;
  kind: DecisionKind;
  by: string;
  risk: number | null;
  users_moved: number;
  /** Free text, e.g. "threshold 0.95 -> 0.9". */
  detail?: string;
  /** Users per group at this check, on watching rows. Missing on rows written before it existed. */
  users?: { cache: number; control: number };
  /** Rollout percentage before a pause, restored on resume. */
  rollout_before?: number;
}

export interface TimelinePoint {
  minute: string;
  arm: "cache" | "control";
  requests: number;
  errors: number;
  latency_ms: number;
}

export interface Detail {
  experiment: Experiment;
  /** Empty until Flagsmith's first results refresh after users arrive. */
  arms: Partial<Record<"cache" | "control", Arm>>;
  risk: number | null;
  results_as_of?: string;
  /** Flagsmith's own verdict on the primary metric. winner is null until one arm leads. */
  verdict?: Verdict | null;
  /** What Flagsmith itself shows now, so the act is visible in its own UI. */
  flagsmith?: { rollout_percentage: number; experiment_status: string; url?: string };
  timeline: TimelinePoint[];
  decisions: Decision[];
}

export type ConfigSource = "flagsmith" | "env";

export interface Settings {
  flagsmith: { url: string; project_name: string; environment_name: string; connected: boolean; results_refreshed_at: string | null };
  telegram: { configured: boolean; linked: boolean };
  defaults: { metric: string; threshold: number; min_sample: number; poll_interval_seconds: number; source?: ConfigSource };
  /** Missing on controllers older than the spanlift_autopause flag, such as the run 8 replay. */
  autopause?: { enabled: boolean; source: ConfigSource };
  version: string;
}

export interface Pipeline {
  window_minutes: number;
  last_event_at: string | null;
  per_minute: { minute: string; exposures: number; requests: number; errors: number }[];
  /** The last complete minute. */
  totals_last_minute: { exposures: number; requests: number; errors: number };
  sources: { event: string; count_last_minute: number }[];
}

export class ApiError extends Error {}

/** True in the GitHub Pages build: reads come from run 8's recorded data and every action is off. */
export const REPLAY = import.meta.env.VITE_REPLAY === "1";
export const REPLAY_NOTE = "Replay of run 8. Actions are off here, run Spanlift locally to use them.";

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  if (REPLAY) {
    if (init?.method && init.method !== "GET") throw new ApiError(REPLAY_NOTE);
    const { replayRead } = await import("./replay");
    return replayRead(path) as T;
  }
  // relative on purpose: the controller may sit behind a path prefix
  const res = await fetch(`api/${path}`, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.error || `The controller answered ${res.status}.`);
  return body as T;
}

const send = <T>(path: string, method: "POST" | "PUT", body: unknown) =>
  call<T>(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const exp = (id: string) => `experiments/${encodeURIComponent(id)}`;

export type Action = "approve" | "keep-paused" | "pause" | "resume";

export const api = {
  experiments: () => call<{ experiments: Experiment[] }>("experiments"),
  decisions: (limit = 50) => call<{ decisions: Decision[] }>(`decisions?limit=${limit}`),
  detail: (id: string) => call<Detail>(exp(id)),
  act: (id: string, action: Action, by: string) => send<{ experiment: Experiment }>(`${exp(id)}/${action}`, "POST", { by }),
  setGuardrail: (id: string, g: Guardrail & { by: string }) => send<Guardrail>(`${exp(id)}/guardrail`, "PUT", g),
  settings: () => call<Settings>("settings"),
  pipeline: () => call<Pipeline>("pipeline"),
  testTelegram: (by: string) => send<{ sent: boolean }>("telegram/test", "POST", { by }),
};
