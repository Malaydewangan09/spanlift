export type Status = "created" | "running" | "paused" | "waiting" | "rolled_out" | "kept_paused" | "completed";
export type DecisionKind = "watching" | "paused" | "approved" | "kept_paused";

export interface Guardrail {
  metric: string;
  threshold: number;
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
  at: string;
  kind: DecisionKind;
  by: string;
  risk: number | null;
  users_moved: number;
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
  timeline: TimelinePoint[];
  decisions: Decision[];
}

export class ApiError extends Error {}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  // relative on purpose: the controller may sit behind a path prefix
  const res = await fetch(`api/${path}`, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.error || `The controller answered ${res.status}.`);
  return body as T;
}

export const api = {
  experiments: () => call<{ experiments: Experiment[] }>("experiments"),
  detail: (id: string) => call<Detail>(`experiments/${encodeURIComponent(id)}`),
  decide: (id: string, action: "approve" | "keep-paused", by: string) =>
    call<{ experiment: Experiment }>(`experiments/${encodeURIComponent(id)}/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ by }),
    }),
};
