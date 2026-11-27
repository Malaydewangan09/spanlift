import { ExternalLink } from "lucide-react";
import { Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { DecisionCard } from "@/components/DecisionCard";
import { GuardrailDialog } from "@/components/GuardrailDialog";
import { Kpis } from "@/components/Kpis";
import { NightTimeline } from "@/components/NightTimeline";
import { Panel, Section } from "@/components/Page";
import { StatusBadge } from "@/components/StatusBadge";
import { TimelineChart } from "@/components/TimelineChart";
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import type { Arm, Detail } from "@/lib/api";
import { brief } from "@/lib/brief";
import { count, hhmm, pct } from "@/lib/format";
import { headline } from "@/lib/headline";
import { href, type Tab } from "@/lib/route";
import { cn } from "@/lib/utils";

// Flagsmith has no results until its first refresh after users arrive, so arms can be empty
const NONE: Arm = { n: 0, error_rate: null, latency_ms: null };
const TABS: { tab: Tab; label: string }[] = [{ tab: "overview", label: "Overview" }, { tab: "evidence", label: "Evidence" }, { tab: "guardrail", label: "Guardrail" }];
const riskConfig = { risk: { label: "Chance errors rose", color: "var(--chart-1)" } } satisfies ChartConfig;

export function ExperimentPage({ id, tab, detail, onChanged }: { id: string; tab: Tab; detail: Detail; onChanged: () => void }) {
  const { experiment: e, risk, timeline, decisions, results_as_of } = detail;
  const g = e.guardrail;
  const cache = detail.arms.cache ?? NONE;
  const control = detail.arms.control ?? NONE;
  const pause = [...decisions].reverse().find((d) => d.kind === "paused" || d.kind === "manual_pause");
  const lift = cache.latency_ms != null && control.latency_ms ? cache.latency_ms / control.latency_ms - 1 : null;
  const latest = headline(decisions);
  const fs = detail.flagsmith;
  const checks = decisions.filter((d) => d.kind === "watching" && d.risk != null).map((d) => ({ at: d.at, risk: d.risk }));

  return (
    <div className="flex flex-col">
      <div className="border-b">
        <div className="mx-auto w-full max-w-6xl px-6 pt-8">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-3">
                <h1 className="text-xl font-semibold tracking-tight">{e.name}</h1>
                <StatusBadge status={e.status} />
              </div>
              <p className="mt-1 text-[13px] text-muted-foreground">
                <span className="font-mono">{e.feature}</span> · {e.started_at ? `started ${hhmm(e.started_at)}` : "not started"} · {count(cache.n + control.n)} users
              </p>
            </div>
            {fs?.url && (
              <a href={fs.url} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-[13px] hover:bg-accent">
                Open in Flagsmith<ExternalLink className="size-3.5" />
              </a>
            )}
          </div>
          <nav className="mt-6 flex gap-5 text-[13px]" aria-label="Experiment">
            {TABS.map((t) => (
              <a key={t.tab} href={href.experiment(id, t.tab)} aria-current={tab === t.tab ? "page" : undefined}
                className={cn("-mb-px border-b-2 pb-2.5 transition-colors", tab === t.tab ? "border-foreground font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
                {t.label}
              </a>
            ))}
          </nav>
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-6 py-8">
        {tab === "overview" && (
          <>
            {e.status === "waiting" ? <DecisionCard detail={detail} onDecided={onChanged} /> : (
              <div>
                <p className="text-base font-medium leading-snug">{latest ? latest.lead : brief(detail).body}</p>
                {latest?.follow && <p className="mt-1 text-[13px] text-muted-foreground">{latest.follow}</p>}
              </div>
            )}
            {fs && (
              <p className="-mt-4 text-xs text-muted-foreground">
                In Flagsmith right now: rollout <span className="font-mono text-foreground">{fs.rollout_percentage}%</span>, experiment <span className="text-foreground">{fs.experiment_status}</span>.
              </p>
            )}
            <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
              <NightTimeline detail={detail} />
              <Section title="At a glance" aside={<a href={href.experiment(id, "evidence")} className="hover:text-foreground">See the evidence</a>}>
                <Kpis cache={cache} control={control} lift={lift} isWorse={risk != null && risk >= g.threshold} />
              </Section>
            </div>
          </>
        )}

        {tab === "evidence" && (
          <>
            <Kpis cache={cache} control={control} lift={lift} isWorse={risk != null && risk >= g.threshold} />
            <TimelineChart timeline={timeline} decisions={decisions} pausedAt={pause?.at} usersMoved={pause?.users_moved} />
            {results_as_of && <p className="-mt-4 text-xs text-muted-foreground">Flagsmith results as of {hhmm(results_as_of)}. They refresh every 5 minutes at most.</p>}
          </>
        )}

        {tab === "guardrail" && (
          <div className="grid gap-8 lg:grid-cols-2">
            <Section title="Rule" aside={<GuardrailDialog id={id} guardrail={g} onSaved={onChanged} />}>
              <Panel className="divide-y px-4">
                {[
                  ["Watch", <span className="font-mono text-xs">{g.metric}</span>],
                  ["Pause when Flagsmith is", `${pct(g.threshold, 0)} sure errors rose`],
                  ["Wait for", `${count(g.min_sample)} users per group`],
                  ["On trip", "pause the experiment, rollout to 0%"],
                  ["Ship the new code", "only after a person approves"],
                ].map(([k, v], i) => (
                  <div key={i} className="flex justify-between gap-4 py-2.5 text-[13px]"><span className="text-muted-foreground">{k}</span><span>{v}</span></div>
                ))}
              </Panel>
            </Section>
            <Section title="Chance errors rose, per check" aside={risk != null ? `now ${pct(risk, 0)}` : undefined}>
              <Panel className="p-4">
                {checks.length < 2 ? <p className="py-10 text-center text-[13px] text-muted-foreground">Needs two checks with results.</p> : (
                  <ChartContainer config={riskConfig} className="aspect-auto h-44 w-full">
                    <LineChart data={checks} margin={{ top: 8, left: 0, right: 8 }}>
                      <XAxis dataKey="at" tickFormatter={hhmm} tickLine={false} axisLine={false} tick={{ fontSize: 11 }} />
                      <YAxis domain={[0, 1]} width={36} tickLine={false} axisLine={false} tickFormatter={(v: number) => `${Math.round(v * 100)}%`} tick={{ fontSize: 11 }} />
                      <ReferenceLine y={g.threshold} stroke="var(--warn)" strokeDasharray="3 3" label={{ value: "pause", position: "insideTopLeft", fill: "var(--warn)", fontSize: 11 }} />
                      <ChartTooltip content={<ChartTooltipContent labelFormatter={(_, p) => hhmm(p[0]?.payload.at)} formatter={(v) => pct(Number(v), 0)} />} />
                      <Line dataKey="risk" type="stepAfter" stroke="var(--color-risk)" strokeWidth={1.5} dot={{ r: 2.5 }} isAnimationActive={false} />
                    </LineChart>
                  </ChartContainer>
                )}
              </Panel>
            </Section>
          </div>
        )}
      </div>
    </div>
  );
}
