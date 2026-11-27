import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import type { Arm } from "@/lib/api";
import { count, pct } from "@/lib/format";
import { cn } from "@/lib/utils";

function Kpi({ label, value, unit, note, tone }: { label: string; value: string; unit?: string; note: ReactNode; tone?: "bad" | "good" }) {
  return (
    <Card className="gap-0 py-5">
      <CardContent>
        <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">{label}</p>
        <p className={cn("mt-2 text-3xl font-extrabold tracking-tight tabular-nums", tone === "bad" && "text-warn", tone === "good" && "text-ok")}>
          {value}
          {unit && value !== "not yet" && <small className="ml-1 text-sm font-medium text-muted-foreground">{unit}</small>}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">{note}</p>
      </CardContent>
    </Card>
  );
}

const range = (a: Arm) => (a.error_ci ? `likely ${pct(a.error_ci[0])} to ${pct(a.error_ci[1])}` : `${count(a.n)} users`);
const ms = (x: number | null) => (x == null ? "not yet" : x.toFixed(1));

export function Kpis({ cache, control, lift }: { cache: Arm; control: Arm; lift: number | null }) {
  const isWorse = cache.error_rate != null && control.error_rate != null && cache.error_rate > control.error_rate;
  return (
    <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
      <Kpi label="Users with errors, new" value={pct(cache.error_rate)} note={range(cache)} tone={isWorse ? "bad" : undefined} />
      <Kpi label="Users with errors, old" value={pct(control.error_rate)} note={range(control)} />
      <Kpi
        label="Latency, new code" value={ms(cache.latency_ms)} unit="ms"
        note={lift == null ? "" : `${lift > 0 ? "+" : ""}${(lift * 100).toFixed(1)}% vs old`}
        tone={lift == null ? undefined : lift < 0 ? "good" : "bad"}
      />
      <Kpi label="Latency, old code" value={ms(control.latency_ms)} unit="ms" note="mean per user" />
    </div>
  );
}
