import { useState } from "react";
import { Empty, Page, Panel } from "@/components/Page";
import { StatusBadge } from "@/components/StatusBadge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Experiment } from "@/lib/api";
import { count, pct } from "@/lib/format";
import { href } from "@/lib/route";
import { ago, countdown, fullTime, useNow } from "@/lib/time";
import { cn } from "@/lib/utils";

type Filter = "all" | "needs" | "running" | "done";
const MATCH: Record<Filter, (e: Experiment) => boolean> = {
  all: () => true,
  needs: (e) => e.status === "waiting",
  running: (e) => e.status === "running" || e.status === "created",
  done: (e) => !["waiting", "running", "created"].includes(e.status),
};

function Risk({ e }: { e: Experiment }) {
  if (e.risk == null) return <span className="text-muted-foreground">No results</span>;
  const isOver = e.risk >= e.guardrail.threshold;
  return (
    <span className="flex items-center gap-2">
      <span className="relative h-1 w-14 rounded-full bg-muted" aria-hidden>
        <span className={cn("absolute inset-y-0 left-0 rounded-full", isOver ? "bg-warn" : "bg-lilac-ink")} style={{ width: `${Math.min(100, e.risk * 100)}%` }} />
      </span>
      <span className={cn("tabular-nums", isOver && "text-warn")}>{pct(e.risk, 0)}</span>
    </span>
  );
}

export function ExperimentsPage({ experiments }: { experiments: Experiment[] }) {
  const now = useNow(1000);
  const [filter, setFilter] = useState<Filter>("all");
  const rows = experiments.filter(MATCH[filter]);
  const n = (f: Filter) => experiments.filter(MATCH[f]).length;

  return (
    <Page wide title="Experiments" description="Every Flagsmith experiment Spanlift guards. Create experiments in Flagsmith, Spanlift picks them up on its next check.">
      <ToggleGroup type="single" value={filter} onValueChange={(v) => v && setFilter(v as Filter)} variant="outline" size="sm" className="self-start">
        {(["all", "needs", "running", "done"] as Filter[]).map((f) => (
          <ToggleGroupItem key={f} value={f} className="gap-1.5 px-3 text-[13px]">
            {{ all: "All", needs: "Needs you", running: "Running", done: "Paused or shipped" }[f]}
            <span className="text-xs tabular-nums text-muted-foreground">{n(f)}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      {rows.length === 0 ? <Empty>No experiments here.</Empty> : (
        <Panel className="overflow-hidden">
          <Table className="text-[13px]">
            <TableHeader>
              <TableRow className="bg-muted/60 hover:bg-muted/60">
                <TableHead className="h-9 pl-4 text-xs font-normal">Experiment</TableHead>
                <TableHead className="h-9 text-xs font-normal">Status</TableHead>
                <TableHead className="h-9 text-xs font-normal">Chance errors rose</TableHead>
                <TableHead className="hidden h-9 text-xs font-normal md:table-cell">Users</TableHead>
                <TableHead className="hidden h-9 text-xs font-normal lg:table-cell">Flagsmith's verdict</TableHead>
                <TableHead className="h-9 pr-4 text-right text-xs font-normal">Updated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((e) => {
                const left = countdown(e.next_check_at, now);
                return (
                  <TableRow key={e.id} className="h-12 cursor-pointer" onClick={() => (location.hash = href.experiment(e.id))}>
                    <TableCell className="pl-4">
                      <a href={href.experiment(e.id)} className="font-medium">{e.name}</a>
                      <div className="font-mono text-xs text-muted-foreground">{e.feature}</div>
                    </TableCell>
                    <TableCell><StatusBadge status={e.status} /></TableCell>
                    <TableCell><Risk e={e} /></TableCell>
                    <TableCell className="hidden tabular-nums text-muted-foreground md:table-cell">{e.users ? count(e.users.cache + e.users.control) : "-"}</TableCell>
                    <TableCell className="hidden text-muted-foreground lg:table-cell">
                      {!e.verdict ? "-" : e.verdict.winner == null ? "No winner yet" : `${e.verdict.winner === "control" ? "Old" : "New"} code, ${pct(e.verdict.chance, 0)}`}
                    </TableCell>
                    <TableCell className="pr-4 text-right font-mono text-xs text-muted-foreground" title={fullTime(e.updated_at)}>
                      {left ? `check in ${left}` : ago(e.updated_at, now)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Panel>
      )}
    </Page>
  );
}
