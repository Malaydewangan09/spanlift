import { ExternalLink } from "lucide-react";
import { DecisionCard } from "@/components/DecisionCard";
import { GuardrailDialog } from "@/components/GuardrailDialog";
import { Kpis } from "@/components/Kpis";
import { NightTimeline } from "@/components/NightTimeline";
import { StatusBadge } from "@/components/StatusBadge";
import { TimelineChart } from "@/components/TimelineChart";
import type { Arm, Detail } from "@/lib/api";
import { brief } from "@/lib/brief";
import { count, hhmm, pct } from "@/lib/format";
import { headline } from "@/lib/headline";

// Flagsmith has no results until its first refresh after users arrive, so arms can be empty
const NONE: Arm = { n: 0, error_rate: null, latency_ms: null };

export function ExperimentPage({ id, detail, onChanged }: { id: string; detail: Detail; onChanged: () => void }) {
  const { experiment: e, risk, timeline, decisions, results_as_of } = detail;
  const g = e.guardrail;
  const cache = detail.arms.cache ?? NONE;
  const control = detail.arms.control ?? NONE;
  const pause = [...decisions].reverse().find((d) => d.kind === "paused" || d.kind === "manual_pause");
  const lift = cache.latency_ms != null && control.latency_ms ? cache.latency_ms / control.latency_ms - 1 : null;
  const latest = headline(decisions);
  const fs = detail.flagsmith;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{e.name}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            <span className="font-mono">{e.feature}</span> · {e.started_at ? `started ${hhmm(e.started_at)}` : "not started"} · {count(cache.n + control.n)} users
          </p>
        </div>
        <StatusBadge status={e.status} />
      </header>

      {e.status === "waiting" ? (
        <DecisionCard detail={detail} onDecided={onChanged} />
      ) : (
        <div>
          <p className="text-lg font-semibold leading-snug">{latest ? latest.lead : brief(detail).body}</p>
          {latest?.follow && <p className="mt-1 text-sm text-muted-foreground">{latest.follow}</p>}
        </div>
      )}

      {fs && (
        <p className="-mt-2 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span>In Flagsmith right now: rollout <span className="font-mono text-foreground">{fs.rollout_percentage}%</span>, experiment <span className="text-foreground">{fs.experiment_status}</span>.</span>
          {fs.url && <a href={fs.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline-offset-4 hover:text-foreground hover:underline">Open in Flagsmith<ExternalLink className="size-3" /></a>}
        </p>
      )}

      <div className="grid gap-10 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <NightTimeline detail={detail} />
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-medium">Evidence</h2>
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              <span>Pauses at {pct(g.threshold, 0)} on <span className="font-mono">{g.metric}</span>, after {count(g.min_sample)} users per group</span>
              <GuardrailDialog id={id} guardrail={g} onSaved={onChanged} />
            </div>
          </div>
          <Kpis cache={cache} control={control} lift={lift} isWorse={risk != null && risk >= g.threshold} />
          <TimelineChart timeline={timeline} decisions={decisions} pausedAt={pause?.at} usersMoved={pause?.users_moved} />
          {results_as_of && <p className="text-xs text-muted-foreground">Flagsmith results as of {hhmm(results_as_of)}. They refresh every 5 minutes at most.</p>}
        </div>
      </div>
    </div>
  );
}
