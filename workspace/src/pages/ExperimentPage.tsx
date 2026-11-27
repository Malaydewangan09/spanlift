import { DecidePanel } from "@/components/DecidePanel";
import { DecisionLine, DecisionLog } from "@/components/DecisionLog";
import { GuardrailCard } from "@/components/GuardrailCard";
import { Kpis } from "@/components/Kpis";
import { StatusBadge } from "@/components/StatusBadge";
import { TimelineChart } from "@/components/TimelineChart";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { Arm, Detail } from "@/lib/api";
import { brief } from "@/lib/brief";
import { count, hhmm } from "@/lib/format";

// Flagsmith has no results until its first refresh after users arrive, so arms can be empty
const NONE: Arm = { n: 0, error_rate: null, latency_ms: null };

export function ExperimentPage({ id, detail, onChanged }: { id: string; detail: Detail; onChanged: () => void }) {
  const { experiment: e, risk, timeline, decisions, results_as_of } = detail;
  const cache = detail.arms.cache ?? NONE;
  const control = detail.arms.control ?? NONE;
  const pause = [...decisions].reverse().find((d) => d.kind === "paused" || d.kind === "manual_pause");
  const decided = [...decisions].reverse().find((d) => d.kind === "approved" || d.kind === "kept_paused");
  const lift = cache.latency_ms != null && control.latency_ms ? cache.latency_ms / control.latency_ms - 1 : null;
  const story = brief(detail);

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{e.name}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            <span className="font-mono">{e.feature}</span> · {e.started_at ? `started ${hhmm(e.started_at)}` : "not started"} · {count(cache.n + control.n)} users
          </p>
        </div>
        <StatusBadge status={e.status} />
      </div>

      {e.status === "waiting" ? (
        <DecidePanel id={id} brief={story} onDecided={onChanged} />
      ) : (
        <Card className="gap-2 py-5">
          <CardHeader>
            <CardDescription>{story.title}</CardDescription>
            <CardTitle className="text-base font-normal leading-relaxed">
              {decided ? <><DecisionLine d={decided} /> <span className="font-mono text-xs text-muted-foreground">{hhmm(decided.at)}</span></> : story.body}
            </CardTitle>
          </CardHeader>
        </Card>
      )}

      <Kpis cache={cache} control={control} lift={lift} isWorse={risk != null && risk >= e.guardrail.threshold} />

      <div className="grid gap-4 @5xl/main:grid-cols-[1.7fr_1fr]">
        <TimelineChart timeline={timeline} decisions={decisions} pausedAt={pause?.at} usersMoved={pause?.users_moved} />
        <div className="grid content-start gap-4">
          <GuardrailCard id={id} guardrail={e.guardrail} risk={risk} resultsAsOf={results_as_of} checks={decisions.filter((d) => d.kind === "watching")} onSaved={onChanged} />
          <DecisionLog decisions={decisions} />
        </div>
      </div>
    </>
  );
}
