import { ChevronRight, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { DecisionCard } from "@/components/DecisionCard";
import { StatusBadge } from "@/components/StatusBadge";
import type { Decision, Detail, Experiment } from "@/lib/api";
import { count, pct } from "@/lib/format";
import { ago, countdown, fullTime, useNow } from "@/lib/time";
import { cn } from "@/lib/utils";

interface Props {
  experiments: Experiment[];
  decisions: Decision[];
  /** Details of experiments waiting for a decision, for their decision cards. */
  waiting: Detail[];
  onChanged: () => void;
}

const WATCHING = new Set(["running", "created"]);
const who = (by: string) => (by === "you" ? "You" : by);

function Section({ title, count: n, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section>
      <h2 className="flex items-center gap-2 text-sm font-medium">{title}<span className="rounded-full bg-muted px-1.5 text-xs font-normal tabular-nums text-muted-foreground">{n}</span></h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Row({ e, children }: { e: Experiment; children: ReactNode }) {
  return (
    <a href={`#/experiments/${e.id}`} className="group grid grid-cols-[1fr_auto] items-center gap-4 border-b px-1 py-3.5 last:border-b-0 hover:bg-muted/40 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1.6fr)_auto]">
      <div className="min-w-0">
        <div className="truncate font-medium">{e.name}</div>
        <div className="truncate font-mono text-xs text-muted-foreground">{e.feature}</div>
      </div>
      <div className="hidden min-w-0 sm:block">{children}</div>
      <ChevronRight className="size-4 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5" />
    </a>
  );
}

function RiskMeter({ risk, threshold }: { risk: number | null | undefined; threshold: number }) {
  return (
    <div className="flex items-center gap-3">
      <div className="relative h-1 w-24 rounded-full bg-muted" aria-hidden>
        <div className={cn("h-full rounded-full", risk != null && risk >= threshold ? "bg-warn" : "bg-lilac")} style={{ width: `${Math.min(100, (risk ?? 0) * 100)}%` }} />
        <span className="absolute -top-0.5 h-2 w-px bg-foreground/50" style={{ left: `${threshold * 100}%` }} />
      </div>
      <span className="text-sm text-muted-foreground">{risk == null ? "No results yet" : `${pct(risk, 0)} chance errors rose`}</span>
    </div>
  );
}

/** Home as an inbox: what needs a person first, then what Spanlift is watching, then what is settled. */
export function OverviewPage({ experiments, decisions, waiting, onChanged }: Props) {
  const now = useNow(1000);
  const watching = experiments.filter((e) => WATCHING.has(e.status));
  const settled = experiments.filter((e) => !WATCHING.has(e.status) && e.status !== "waiting");
  const pauses = decisions.filter((d) => d.kind === "paused");
  const moved = decisions.filter((d) => d.kind === "paused" || d.kind === "manual_pause").reduce((s, d) => s + d.users_moved, 0);
  const latestFor = (id: number) => decisions.find((d) => d.experiment === id && ["approved", "kept_paused", "manual_pause", "paused"].includes(d.kind));

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-10">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">
          {waiting.length ? `${waiting.length === 1 ? "One experiment needs" : `${waiting.length} experiments need`} you.` : watching.length ? "All quiet." : "Nothing running."}
        </h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {watching.length ? `Spanlift is watching ${watching.length === 1 ? "1 experiment" : `${watching.length} experiments`}.` : "Start an experiment in Flagsmith and Spanlift begins watching."}
          {pauses.length > 0 && <> It has paused {pauses.length === 1 ? "one" : pauses.length} on its own and moved {count(moved)} users back. Nobody was paged.</>}
        </p>
      </header>

      {waiting.length > 0 && (
        <Section title="Needs you" count={waiting.length}>
          <div className="flex flex-col gap-4">{waiting.map((d) => <DecisionCard key={d.experiment.id} detail={d} onDecided={onChanged} showLink />)}</div>
        </Section>
      )}

      <Section title="Watching" count={watching.length}>
        {watching.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">Nothing running right now.</p>
        ) : (
          <div className="rounded-lg border px-3">
            {watching.map((e) => {
              const left = countdown(e.next_check_at, now);
              return (
                <Row key={e.id} e={e}>
                  <div className="flex items-center justify-between gap-4">
                    {e.status === "created" ? <span className="text-sm text-muted-foreground">Not started in Flagsmith yet</span> : <RiskMeter risk={e.risk} threshold={e.guardrail.threshold} />}
                    <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">{left ? `next check ${left}` : e.users ? `${count(e.users.cache + e.users.control)} users` : ""}</span>
                  </div>
                </Row>
              );
            })}
          </div>
        )}
      </Section>

      {settled.length > 0 && (
        <Section title="Paused or shipped" count={settled.length}>
          <div className="rounded-lg border px-3">
            {settled.map((e) => {
              const d = latestFor(e.id);
              return (
                <Row key={e.id} e={e}>
                  <div className="flex items-center justify-between gap-4">
                    <StatusBadge status={e.status} />
                    {d && (
                      <span className="truncate text-xs text-muted-foreground" title={fullTime(d.at)}>
                        {d.kind === "approved" ? `Approved by ${who(d.by)}` : d.kind === "kept_paused" ? `Kept paused by ${who(d.by)}` : d.kind === "manual_pause" ? `Paused by ${who(d.by)}` : "Paused by Spanlift"} · {ago(d.at, now)}
                      </span>
                    )}
                  </div>
                </Row>
              );
            })}
          </div>
        </Section>
      )}

      {pauses.length > 0 && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="size-3.5" />Every pause here came from Flagsmith's own statistics, not a guess. Rollout always waits for a person.
        </p>
      )}
    </div>
  );
}
