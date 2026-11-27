import { useState } from "react";
import { Empty, Page, Panel } from "@/components/Page";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Decision } from "@/lib/api";
import { count, hhmm, pct } from "@/lib/format";
import { href } from "@/lib/route";
import { ago, fullTime, useNow } from "@/lib/time";
import { cn } from "@/lib/utils";

type Filter = "all" | "spanlift" | "people";
const isSpanlift = (d: Decision) => d.by === "spanlift";
const who = (by: string) => (by === "you" ? "You" : by);

function line(d: Decision): { text: string; tone?: "warn" | "ok" | "lilac" } {
  switch (d.kind) {
    case "paused": return { text: `Paused it on its own, ${pct(d.risk, 0)} sure errors rose. ${count(d.users_moved)} users back on the old code.`, tone: "warn" };
    case "manual_pause": return { text: `${who(d.by)} paused it. ${count(d.users_moved)} users back on the old code.`, tone: "warn" };
    case "resumed": return { text: `${who(d.by)} resumed it.${d.detail ? ` ${d.detail[0].toUpperCase()}${d.detail.slice(1)}.` : ""}`, tone: "lilac" };
    case "approved": return { text: `${who(d.by)} approved it. The new code ships to everyone.`, tone: "ok" };
    case "kept_paused": return { text: `${who(d.by)} kept it paused.` };
    case "guardrail_changed": return { text: `${who(d.by)} changed the guardrail${d.detail ? `: ${d.detail}` : ""}.` };
    case "notified": return d.detail?.includes("failed") ? { text: `Could not send the morning brief: ${d.detail}.`, tone: "warn" } : { text: "Sent the morning brief to Telegram.", tone: "lilac" };
    default: return { text: d.risk == null ? "Checked Flagsmith." : `Checked Flagsmith: ${pct(d.risk, 0)} chance errors rose.` };
  }
}

const DOT = { warn: "bg-warn", ok: "bg-ok", lilac: "bg-lilac-ink" } as const;

/** Every pause, brief and decision across experiments, newest first. */
export function ActivityPage({ decisions }: { decisions: Decision[] }) {
  const now = useNow(30_000);
  const [filter, setFilter] = useState<Filter>("all");
  const rows = decisions.filter((d) => filter === "all" || (filter === "spanlift") === isSpanlift(d));

  return (
    <Page wide title="Activity" description="What Spanlift did on its own, and what people decided. Kept on the controller's disk.">
      <ToggleGroup type="single" value={filter} onValueChange={(v) => v && setFilter(v as Filter)} variant="outline" size="sm" className="self-start">
        <ToggleGroupItem value="all" className="px-3 text-[13px]">All</ToggleGroupItem>
        <ToggleGroupItem value="spanlift" className="px-3 text-[13px]">By Spanlift</ToggleGroupItem>
        <ToggleGroupItem value="people" className="px-3 text-[13px]">By people</ToggleGroupItem>
      </ToggleGroup>
      {rows.length === 0 ? <Empty>Nothing yet.</Empty> : (
        <Panel className="divide-y">
          {rows.map((d, i) => {
            const l = line(d);
            return (
              <div key={`${d.experiment}-${d.at}-${d.kind}-${i}`} className="grid grid-cols-[5.5rem_1fr_auto] items-start gap-4 px-4 py-3 text-[13px]">
                <time className="pt-px font-mono text-xs tabular-nums text-muted-foreground" title={fullTime(d.at)}>{hhmm(d.at)}</time>
                <div className="flex min-w-0 items-start gap-2.5">
                  <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", l.tone ? DOT[l.tone] : "bg-muted-foreground/40")} />
                  <div className="min-w-0">
                    <p>{l.text}</p>
                    {d.experiment_name && <a href={href.experiment(d.experiment)} className="text-xs text-muted-foreground hover:text-foreground hover:underline">{d.experiment_name}</a>}
                  </div>
                </div>
                <span className="whitespace-nowrap text-xs text-muted-foreground">{isSpanlift(d) ? "Spanlift" : who(d.by)} · {ago(d.at, now)}</span>
              </div>
            );
          })}
        </Panel>
      )}
    </Page>
  );
}
