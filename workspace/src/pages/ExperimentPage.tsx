import { ArrowLeft } from "lucide-react";
import { DecidePanel } from "@/components/DecidePanel";
import { DecisionLine, DecisionLog } from "@/components/DecisionLog";
import { GuardrailCard } from "@/components/GuardrailCard";
import { Kpis } from "@/components/Kpis";
import { StatusBadge } from "@/components/StatusBadge";
import { TimelineChart } from "@/components/TimelineChart";
import { Card, CardContent } from "@/components/ui/card";
import type { Arm, Detail } from "@/lib/api";
import { count, hhmm } from "@/lib/format";

// Flagsmith has no results until its first refresh after users arrive, so arms can be empty
const NONE: Arm = { n: 0, error_rate: null, latency_ms: null };

export function ExperimentPage({ id, detail, onChanged }: { id: string; detail: Detail; onChanged: () => void }) {
  const { experiment: e, risk, timeline, decisions, results_as_of } = detail;
  const cache = detail.arms.cache ?? NONE;
  const control = detail.arms.control ?? NONE;
  const paused = decisions.find((d) => d.kind === "paused");
  const decided = decisions.find((d) => d.kind === "approved" || d.kind === "kept_paused");
  const lift = cache.latency_ms != null && control.latency_ms ? cache.latency_ms / control.latency_ms - 1 : null;

  return (
    <div className="space-y-3.5">
      <a href="#/" className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Experiments
      </a>
      <div className="flex items-start justify-between gap-5">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">{e.name}</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            <code className="font-mono">{e.feature}</code> · {e.started_at ? `started ${hhmm(e.started_at)}` : "not started"} · {count(cache.n + control.n)} users
          </p>
        </div>
        <StatusBadge status={e.status} />
      </div>

      {e.status === "waiting" && <DecidePanel id={id} pausedAt={paused?.at} usersMoved={paused?.users_moved} lift={lift} onDecided={onChanged} />}
      {decided && (
        <Card className="py-4">
          <CardContent className="text-sm"><DecisionLine d={decided} /> <span className="font-mono text-xs text-muted-foreground">{hhmm(decided.at)}</span></CardContent>
        </Card>
      )}

      <Kpis cache={cache} control={control} lift={lift} />

      <div className="grid gap-3.5 lg:grid-cols-[1.7fr_1fr]">
        <TimelineChart timeline={timeline} pausedAt={paused?.at} />
        <div className="space-y-3.5">
          <GuardrailCard guardrail={e.guardrail} risk={risk} resultsAsOf={results_as_of} checks={decisions.filter((d) => d.kind === "watching")} />
          <DecisionLog decisions={decisions} />
        </div>
      </div>
    </div>
  );
}
