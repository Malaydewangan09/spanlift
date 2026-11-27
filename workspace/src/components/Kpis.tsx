import { TrendingDown, TrendingUp } from "lucide-react";
import { StatCard } from "@/components/StatCard";
import type { Arm } from "@/lib/api";
import { count, pct } from "@/lib/format";

const range = (a: Arm) => (a.error_ci ? `likely ${pct(a.error_ci[0])} to ${pct(a.error_ci[1])}` : `${count(a.n)} users`);
const ms = (x: number | null) => (x == null ? "not yet" : x.toFixed(1));

export function Kpis({ cache, control, lift, isWorse }: { cache: Arm; control: Arm; lift: number | null; isWorse: boolean }) {
  const errGap = cache.error_rate != null && control.error_rate != null ? cache.error_rate - control.error_rate : null;
  return (
    <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @5xl/main:grid-cols-4">
      <StatCard
        label="Users with errors, new code" value={pct(cache.error_rate)}
        badge={errGap == null ? undefined : {
          text: `${errGap > 0 ? "+" : ""}${(errGap * 100).toFixed(1)} pts`,
          icon: errGap > 0 ? <TrendingUp /> : <TrendingDown />, tone: isWorse ? "bad" : undefined,
        }}
        // the gap alone is noise until Flagsmith is as sure as the guardrail asks
        lead={errGap == null ? undefined : isWorse ? "More users hit errors" : "No clear difference yet"}
        note={range(cache)}
      />
      <StatCard label="Users with errors, old code" value={pct(control.error_rate)} lead="The baseline" note={range(control)} />
      <StatCard
        label="Latency, new code" value={ms(cache.latency_ms)} unit="ms"
        badge={lift == null ? undefined : {
          text: `${lift > 0 ? "+" : ""}${(lift * 100).toFixed(1)}%`,
          icon: lift < 0 ? <TrendingDown /> : <TrendingUp />, tone: lift < 0 ? "good" : "bad",
        }}
        lead={lift == null ? undefined : lift < 0 ? `${Math.abs(lift * 100).toFixed(0)}% faster per user` : `${(lift * 100).toFixed(0)}% slower per user`}
        note="mean per user"
      />
      <StatCard label="Latency, old code" value={ms(control.latency_ms)} unit="ms" lead="The baseline" note="mean per user" />
    </div>
  );
}
