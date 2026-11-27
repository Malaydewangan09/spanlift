import { DecidePanel } from "@/components/DecidePanel";
import { DecisionLine, DecisionLog } from "@/components/DecisionLog";
import { GuardrailCard } from "@/components/GuardrailCard";
import { Kpis } from "@/components/Kpis";
import { StatusBadge } from "@/components/StatusBadge";
import { TimelineChart } from "@/components/TimelineChart";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { Arm, Detail } from "@/lib/api";
import { brief } from "@/lib/brief";
import { headline } from "@/lib/headline";
import { ExternalLink } from "lucide-react";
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
  const latest = headline(decisions);
  const fs = detail.flagsmith;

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
        <DecidePanel id={id} brief={story} verdict={detail.verdict} onDecided={onChanged} />
      ) : (
        <Card className="gap-2 py-5">
          <CardHeader>
            <CardDescription>{latest ? (latest.isAuto ? "Latest action by Spanlift" : "Latest action") : story.title}</CardDescription>
            <CardTitle className="text-lg font-semibold leading-snug">{latest ? latest.lead : story.body}</CardTitle>
            {latest && <p className="text-sm text-muted-foreground">{latest.follow ?? (decided ? <DecisionLine d={decided} /> : story.body)}</p>}
          </CardHeader>
        </Card>
      )}

      {fs && (
        <p className="-mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span>In Flagsmith right now: rollout <span className="font-mono text-foreground">{fs.rollout_percentage}%</span>, experiment <span className="text-foreground">{fs.experiment_status}</span>.</span>
          {fs.url && <a href={fs.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline-offset-4 hover:text-foreground hover:underline">Open in Flagsmith<ExternalLink className="size-3" /></a>}
        </p>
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
