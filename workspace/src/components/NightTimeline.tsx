import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import type { Decision, Detail } from "@/lib/api";
import { count, hhmm, pct } from "@/lib/format";
import { countdown, fullTime, useNow } from "@/lib/time";
import { cn } from "@/lib/utils";

type Tone = "muted" | "lilac" | "warn" | "ok";
interface Step { key: string; at?: string; title: ReactNode; tone: Tone; details?: [string, string][]; isPending?: boolean }

const DOT: Record<Tone, string> = { muted: "bg-muted-foreground/40", lilac: "bg-lilac", warn: "bg-warn", ok: "bg-ok" };
const who = (by: string) => (by === "you" ? "You" : by);

function steps(d: Detail, now: number): Step[] {
  const { experiment: e, decisions } = d;
  const g = e.guardrail;
  const out: Step[] = [];
  if (e.started_at) {
    out.push({ key: "start", at: e.started_at, tone: "lilac", title: "Experiment started. Half the users get the new code.",
      details: [["Guardrail", `${pct(g.threshold, 0)} sure on ${g.metric}`], ["Waits for", `${count(g.min_sample)} users per group`]] });
  }
  const lastSent = [...decisions].reverse().find((x) => x.kind === "notified" && !x.detail?.includes("failed"));
  decisions.forEach((x: Decision, i) => {
    const key = `${x.kind}-${x.at}-${i}`;
    const users: [string, string][] = x.users ? [["Users on new code", count(x.users.cache)], ["Users on old code", count(x.users.control)]] : [];
    switch (x.kind) {
      case "watching":
        out.push(x.risk == null
          ? { key, at: x.at, tone: "muted", title: "Checked Flagsmith. Not enough data yet.", details: users.length ? users : undefined }
          : { key, at: x.at, tone: x.risk >= g.threshold ? "warn" : "muted", title: <>Checked Flagsmith: <b className="font-medium">{pct(x.risk, 0)}</b> chance errors rose.{x.risk < g.threshold && " Kept watching."}</>,
              details: [...users, ["Pauses at", pct(g.threshold, 0)]] });
        break;
      case "paused":
        out.push({ key, at: x.at, tone: "warn", title: <><b className="font-medium text-warn">Spanlift paused it</b>, {pct(x.risk, 0)} sure errors rose.</>,
          details: [["Users moved back", count(x.users_moved)], ["Rollout in Flagsmith", "0%"], ["Who was paged", "nobody"]] });
        break;
      case "manual_pause":
        out.push({ key, at: x.at, tone: "warn", title: <><b className="font-medium text-warn">{who(x.by)} paused it.</b></>, details: [["Users moved back", count(x.users_moved)]] });
        break;
      case "notified":
        if (x.detail?.includes("failed")) {
          if (!lastSent || Date.parse(lastSent.at) < Date.parse(x.at)) out.push({ key, at: x.at, tone: "warn", title: "Could not send the morning brief.", details: [["Reason", x.detail]] });
        } else {
          out.push({ key, at: x.at, tone: "lilac", title: <>Sent the morning brief{x.detail?.includes("Telegram") ? " to Telegram" : ""}.</>, details: [["Buttons", "Approve rollout, Keep paused"]] });
        }
        break;
      case "approved":
        out.push({ key, at: x.at, tone: "ok", title: <><b className="font-medium text-ok">{who(x.by)} approved it.</b> The new code ships to everyone.</> });
        break;
      case "kept_paused":
        out.push({ key, at: x.at, tone: "muted", title: <><b className="font-medium">{who(x.by)} kept it paused.</b> Everyone stays on the old code.</> });
        break;
      case "resumed":
        out.push({ key, at: x.at, tone: "lilac", title: <><b className="font-medium">{who(x.by)} resumed it.</b>{x.detail ? ` ${x.detail[0].toUpperCase()}${x.detail.slice(1)}.` : ""}</> });
        break;
      case "guardrail_changed":
        out.push({ key, at: x.at, tone: "muted", title: <>{who(x.by)} changed the guardrail.</>, details: x.detail ? [["Change", x.detail]] : undefined });
        break;
    }
  });
  if (e.status === "waiting") out.push({ key: "pending", tone: "warn", isPending: true, title: <b className="font-medium">Waiting for you.</b> });
  if (e.status === "running") {
    const left = countdown(e.next_check_at, now);
    out.push({ key: "pending", tone: "lilac", isPending: true, title: left ? `Next check in ${left}.` : "Checking Flagsmith." });
  }
  return out;
}

/** The night as a story: each step one sentence with its time, opening to the numbers behind it. */
export function NightTimeline({ detail }: { detail: Detail }) {
  const now = useNow(1000);
  const list = steps(detail, now);
  return (
    <section>
      <h2 className="text-sm font-medium">The night</h2>
      <ol className="mt-4">
        {list.map((s, i) => (
          <li key={s.key} className="relative grid grid-cols-[3.25rem_1rem_1fr] gap-x-3 pb-5 last:pb-0">
            <time className="pt-px text-right font-mono text-xs tabular-nums text-muted-foreground" title={s.at ? fullTime(s.at) : undefined}>{s.at ? hhmm(s.at) : ""}</time>
            <span className="relative flex justify-center">
              {i < list.length - 1 && <span className="absolute top-3 bottom-[-1.25rem] w-px bg-border" aria-hidden />}
              <span className={cn("relative mt-1.5 size-2 rounded-full ring-4 ring-background", DOT[s.tone], s.isPending && "animate-pulse")} aria-hidden />
            </span>
            {s.details ? (
              <Collapsible className="group min-w-0">
                <CollapsibleTrigger className="flex w-full items-start gap-1 text-left text-sm leading-relaxed hover:text-foreground">
                  <span className="min-w-0 flex-1">{s.title}</span>
                  <ChevronRight className="mt-1 size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <dl className="mt-2 grid gap-1 rounded-md bg-muted/50 px-3 py-2 text-xs">
                    {s.details.map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-3"><dt className="text-muted-foreground">{k}</dt><dd className="text-right tabular-nums">{v}</dd></div>
                    ))}
                  </dl>
                </CollapsibleContent>
              </Collapsible>
            ) : (
              <p className={cn("min-w-0 text-sm leading-relaxed", s.isPending && "text-muted-foreground")}>{s.title}</p>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
