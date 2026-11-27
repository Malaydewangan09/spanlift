import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { Decision } from "@/lib/api";
import { count, hhmm, pct } from "@/lib/format";
import { cn } from "@/lib/utils";

export function DecisionLine({ d }: { d: Decision }) {
  switch (d.kind) {
    case "watching":
      return d.risk == null ? <>Checked. Not enough users yet.</> : <>Checked. {pct(d.risk, 0)} chance errors rose.</>;
    case "paused":
      return <><span className="font-medium text-warn">Paused itself.</span> {pct(d.risk, 0)} sure errors rose. Rollout set to 0%, {count(d.users_moved)} users back on the old code.</>;
    case "manual_pause":
      return <><span className="font-medium text-warn">Paused by {d.by}.</span> Rollout set to 0%, {count(d.users_moved)} users back on the old code.</>;
    case "resumed":
      return <><span className="font-medium text-lilac-ink">Resumed by {d.by}.</span>{d.detail ? ` ${d.detail[0].toUpperCase()}${d.detail.slice(1)}.` : ""}</>;
    case "approved":
      return <><span className="font-medium text-ok">Shipped the new code to everyone.</span> Approved by {d.by}.</>;
    case "kept_paused":
      return <><span className="font-medium">Kept paused.</span> Decided by {d.by}.</>;
    case "notified":
      return d.detail?.includes("failed")
        ? <><span className="font-medium text-warn">Could not send the morning brief.</span> {d.detail}.</>
        : <><span className="font-medium">Sent the morning brief{d.detail?.includes("Telegram") ? " to Telegram" : ""},</span> with buttons to decide.</>;
    case "guardrail_changed":
      return <><span className="font-medium">Guardrail changed by {d.by}.</span>{d.detail ? ` ${d.detail}.` : ""}</>;
  }
}

const DOT: Record<Decision["kind"], string> = {
  watching: "bg-muted-foreground/40",
  paused: "bg-warn",
  manual_pause: "bg-warn",
  resumed: "bg-lilac",
  approved: "bg-ok",
  kept_paused: "bg-muted-foreground/60",
  guardrail_changed: "bg-muted-foreground/60",
  notified: "bg-lilac",
};

/** Timeline of what Spanlift and people did. Shows `experiment_name` when rows come from several experiments. */
export function DecisionLog({ decisions, title = "Decision log", description, showExperiment = false }: {
  decisions: Decision[]; title?: string; description?: string; showExperiment?: boolean;
}) {
  // one row per 5-minute poll would bury the decisions, so the latest check shows only while nothing was decided after it
  const latest = decisions.at(-1);
  const rows = decisions.filter((d) => d.kind !== "watching" || d === latest);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? <p className="text-sm text-muted-foreground">Nothing yet. Spanlift is watching.</p> : (
          <ol className="relative space-y-5 border-l pl-5">
            {rows.map((d) => (
              <li key={`${d.experiment}-${d.at}-${d.kind}`} className="relative text-sm leading-relaxed">
                <span className={cn("absolute -left-[24.5px] top-1.5 size-2 rounded-full ring-4 ring-card", DOT[d.kind])} aria-hidden />
                <div className="flex items-baseline gap-2 text-xs text-muted-foreground">
                  <time className="font-mono tabular-nums">{hhmm(d.at)}</time>
                  {showExperiment && d.experiment_name && <a href={`#/experiments/${d.experiment}`} className="truncate hover:text-foreground hover:underline">{d.experiment_name}</a>}
                </div>
                <p className="mt-0.5"><DecisionLine d={d} /></p>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
