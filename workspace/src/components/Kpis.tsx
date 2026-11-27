import type { Arm } from "@/lib/api";
import { count, pct } from "@/lib/format";
import { cn } from "@/lib/utils";

function Stat({ label, value, unit, note, tone }: { label: string; value: string; unit?: string; note: string; tone?: "bad" | "good" }) {
  return (
    <div className="px-4 py-3.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-xl font-semibold tabular-nums tracking-tight", tone === "bad" && "text-warn", tone === "good" && "text-ok")}>
        {value}{unit && value !== "not yet" && <span className="ml-0.5 text-sm font-normal text-muted-foreground">{unit}</span>}
      </p>
      <p className="mt-0.5 truncate text-xs text-muted-foreground">{note}</p>
    </div>
  );
}

const range = (a: Arm) => (a.error_ci ? `likely ${pct(a.error_ci[0])} to ${pct(a.error_ci[1])}` : `${count(a.n)} users`);
const ms = (x: number | null) => (x == null ? "not yet" : x.toFixed(1));

/** The four numbers behind the decision, as one strip. Errors only read as worse once Flagsmith is as sure as the guardrail asks. */
export function Kpis({ cache, control, lift, isWorse }: { cache: Arm; control: Arm; lift: number | null; isWorse: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border lg:grid-cols-4 [&>*]:bg-background">
      <Stat label="Users with errors, new" value={pct(cache.error_rate)} note={range(cache)} tone={isWorse ? "bad" : undefined} />
      <Stat label="Users with errors, old" value={pct(control.error_rate)} note={range(control)} />
      <Stat label="Latency, new" value={ms(cache.latency_ms)} unit="ms" note={lift == null ? "mean per user" : `${lift > 0 ? "+" : ""}${(lift * 100).toFixed(1)}% against old`} tone={lift == null ? undefined : lift < 0 ? "good" : "bad"} />
      <Stat label="Latency, old" value={ms(control.latency_ms)} unit="ms" note="mean per user" />
    </div>
  );
}
