import { ChevronRight } from "lucide-react";
import { StatusBadge } from "@/components/StatusBadge";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Experiment } from "@/lib/api";
import { hhmm } from "@/lib/format";

export function ExperimentsPage({ experiments }: { experiments: Experiment[] }) {
  return (
    <>
      <h1 className="text-3xl font-extrabold tracking-tight">Experiments</h1>
      <p className="mt-1.5 text-muted-foreground">Every experiment Spanlift guards. It pauses on its own when errors rise, and waits for you to roll out.</p>
      <Card className="mt-6 py-0">
        {experiments.length === 0 ? (
          <p className="px-5 py-12 text-center text-muted-foreground">No experiments yet. Create one in Flagsmith with a guardrail metric and it shows up here.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="font-mono text-[11px] uppercase tracking-wider [&>th]:text-muted-foreground">
                <TableHead className="pl-5">Experiment</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden md:table-cell">Guardrail</TableHead>
                <TableHead className="hidden md:table-cell">Updated</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {experiments.map((e) => (
                <TableRow key={e.id} className="cursor-pointer" onClick={() => (location.hash = `#/experiments/${e.id}`)}>
                  <TableCell className="py-4 pl-5">
                    <a href={`#/experiments/${e.id}`} className="block font-semibold">{e.name}</a>
                    <code className="font-mono text-xs text-muted-foreground">{e.feature}</code>
                  </TableCell>
                  <TableCell><StatusBadge status={e.status} /></TableCell>
                  <TableCell className="hidden md:table-cell">{e.guardrail.metric}</TableCell>
                  <TableCell className="hidden font-mono text-xs md:table-cell">{hhmm(e.updated_at)}</TableCell>
                  <TableCell><ChevronRight className="size-4 text-muted-foreground" /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </>
  );
}
