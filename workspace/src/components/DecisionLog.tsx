import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Decision } from "@/lib/api";
import { count, hhmm, pct } from "@/lib/format";

export function DecisionLine({ d }: { d: Decision }) {
  switch (d.kind) {
    case "watching":
      return d.risk == null ? <><b>Checked.</b> Not enough users yet.</> : <><b>Checked.</b> {pct(d.risk, 0)} chance errors rose.</>;
    case "paused":
      return <><b className="text-warn">Paused itself.</b> {pct(d.risk, 0)} sure errors rose. Rollout set to 0%, {count(d.users_moved)} users back on the old code.</>;
    case "approved":
      return <><b className="text-ok">Shipped the new code to everyone.</b> Approved by {d.by}.</>;
    case "kept_paused":
      return <><b>Kept paused.</b> Decided by {d.by}.</>;
  }
}

export function DecisionLog({ decisions }: { decisions: Decision[] }) {
  // one row per 5-minute poll would bury the decisions, so the latest check shows only while nothing was decided after it
  const last = decisions.at(-1);
  const rows = decisions.filter((d) => d.kind !== "watching" || d === last);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Decision log</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="-mt-3 divide-y">
          {rows.length === 0 && <li className="py-3 text-sm text-muted-foreground">Nothing yet. Spanlift is watching.</li>}
          {rows.map((d) => (
            <li key={`${d.at}-${d.kind}`} className="grid grid-cols-[3.5rem_1fr] gap-3 py-3 text-sm leading-relaxed">
              <time className="pt-0.5 font-mono text-xs text-muted-foreground">{hhmm(d.at)}</time>
              <span><DecisionLine d={d} /></span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
