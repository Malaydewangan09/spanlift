import { ArrowRight, Moon, ShieldCheck, Zap } from "lucide-react";
import { DecisionLog } from "@/components/DecisionLog";
import { StatCard } from "@/components/StatCard";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Decision, Detail, Experiment } from "@/lib/api";
import { brief } from "@/lib/brief";
import { headline } from "@/lib/headline";
import { count, hhmm } from "@/lib/format";

interface Props {
  experiments: Experiment[];
  decisions: Decision[];
  /** Detail of the experiment waiting for a decision, if any. */
  waiting: Detail | null;
}

export function OverviewPage({ experiments, decisions, waiting }: Props) {
  const autoPauses = decisions.filter((d) => d.kind === "paused");
  const moved = decisions.filter((d) => d.kind === "paused" || d.kind === "manual_pause").reduce((s, d) => s + d.users_moved, 0);
  const running = experiments.filter((e) => e.status === "running").length;
  const waitingCount = experiments.filter((e) => e.status === "waiting").length;
  const story = waiting ? brief(waiting) : null;
  const latest = headline(decisions);

  return (
    <>
      {story && waiting && (
        <Card className="border-warn/30 bg-gradient-to-br from-warn/[0.04] to-card">
          <CardHeader>
            <CardDescription className="flex items-center gap-1.5"><Moon className="size-3.5" />{story.title}</CardDescription>
            <CardTitle className="text-xl">{waiting.experiment.name} is waiting for you.</CardTitle>
            <CardAction>
              <Button asChild><a href={`#/experiments/${waiting.experiment.id}`}>Decide<ArrowRight /></a></Button>
            </CardAction>
          </CardHeader>
          <CardContent><p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">{story.body}</p></CardContent>
        </Card>
      )}

      {!story && (
        <Card className="@container/card">
          <CardHeader>
            <CardDescription className="flex items-center gap-1.5"><Zap className="size-3.5" />{latest ? (latest.isAuto ? "Latest action by Spanlift" : "Latest action") : "Watching"}</CardDescription>
            <CardTitle className="text-xl leading-snug font-semibold @[600px]/card:text-2xl">
              {latest ? latest.lead : `Spanlift is watching ${experiments.length === 1 ? "1 experiment" : `${experiments.length} experiments`}. Nothing has tripped yet.`}
            </CardTitle>
            {latest && (
              <CardAction>
                <Button variant="outline" size="sm" asChild><a href={`#/experiments/${latest.experiment}`}>See the night<ArrowRight /></a></Button>
              </CardAction>
            )}
          </CardHeader>
          {latest && (
            <CardContent className="text-sm text-muted-foreground">
              {latest.experimentName && <span className="font-medium text-foreground">{latest.experimentName}. </span>}
              {latest.follow ?? "It is waiting for a decision."}
            </CardContent>
          )}
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @5xl/main:grid-cols-4">
        <StatCard label="Experiments guarded" value={count(experiments.length)} lead={`${running} running now`} note="Every experiment with a guardrail" />
        <StatCard
          label="Paused by Spanlift" value={count(autoPauses.length)}
          badge={autoPauses.length ? { text: "on its own", icon: <ShieldCheck /> } : undefined}
          lead={autoPauses[0] ? `Last at ${hhmm(autoPauses[0].at)}` : "Nothing tripped yet"} note="No one was paged"
        />
        <StatCard label="Users moved back" value={count(moved)} lead="Back on the old code" note="When an experiment was paused" />
        <StatCard
          label="Waiting for you" value={count(waitingCount)}
          badge={waitingCount ? { text: "decide", tone: "bad" } : undefined}
          lead={waitingCount ? "Paused, needs your call" : "Nothing to decide"} note="Rollout always waits for a person"
        />
      </div>

      <div className="grid gap-4 @5xl/main:grid-cols-[1.6fr_1fr]">
        <Card className="pb-0">
          <CardHeader>
            <CardTitle>Experiments</CardTitle>
            <CardDescription>Spanlift pauses on its own when errors rise, and waits for you to roll out.</CardDescription>
          </CardHeader>
          <CardContent className="px-0">
            {experiments.length === 0 ? (
              <p className="px-6 pb-8 text-sm text-muted-foreground">No experiments yet. Create one in Flagsmith with a guardrail metric and it shows up here.</p>
            ) : (
              <Table>
                <TableHeader className="bg-muted/50">
                  <TableRow>
                    <TableHead className="pl-6">Experiment</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="hidden @3xl/main:table-cell">Guardrail</TableHead>
                    <TableHead className="hidden pr-6 text-right @3xl/main:table-cell">Updated</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {experiments.map((e) => (
                    <TableRow key={e.id} className="cursor-pointer" onClick={() => (location.hash = `#/experiments/${e.id}`)}>
                      <TableCell className="py-3 pl-6">
                        <a href={`#/experiments/${e.id}`} className="font-medium hover:underline">{e.name}</a>
                        <div className="font-mono text-xs text-muted-foreground">{e.feature}</div>
                      </TableCell>
                      <TableCell><StatusBadge status={e.status} /></TableCell>
                      <TableCell className="hidden text-muted-foreground @3xl/main:table-cell">{Math.round(e.guardrail.threshold * 100)}% on <span className="font-mono text-xs">{e.guardrail.metric}</span></TableCell>
                      <TableCell className="hidden pr-6 text-right font-mono text-xs text-muted-foreground @3xl/main:table-cell">{hhmm(e.updated_at)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
        <DecisionLog decisions={decisions.slice(0, 8)} title="Recent decisions" description="What Spanlift and your team did, newest first." showExperiment />
      </div>
    </>
  );
}
