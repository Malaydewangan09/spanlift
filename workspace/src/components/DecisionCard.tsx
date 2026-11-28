import { ArrowRight, Moon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, REPLAY, REPLAY_NOTE, type Detail, type Verdict } from "@/lib/api";
import { count, pct, savedName, saveName } from "@/lib/format";
import { ago, fullTime, useNow } from "@/lib/time";
import { cn } from "@/lib/utils";

export const verdictLine = (v: Verdict): string =>
  v.winner == null ? `no winner yet on ${v.metric}`
  : `the ${v.winner === "control" ? "old" : "new"} code wins, ${pct(v.chance, 0)} sure`;

function Fact({ label, value, tone }: { label: string; value: string; tone?: "bad" | "good" }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("mt-0.5 text-sm font-medium", tone === "bad" && "text-warn", tone === "good" && "text-ok")}>{value}</dd>
    </div>
  );
}

/** The one thing that needs a person: what Spanlift did, the evidence in one line, and the decision. */
export function DecisionCard({ detail, onDecided, showLink = false }: { detail: Detail; onDecided: () => void; showLink?: boolean }) {
  const now = useNow(30_000);
  const [by, setBy] = useState(savedName);
  const [isBusy, setBusy] = useState(false);
  const { experiment: e, arms, verdict } = detail;
  const id = String(e.id);
  const pause = [...detail.decisions].reverse().find((d) => d.kind === "paused" || d.kind === "manual_pause");
  const isOldBetter = verdict?.winner === "control";

  const cacheErr = arms.cache?.error_rate, ctrlErr = arms.control?.error_rate;
  const lift = arms.cache?.latency_ms != null && arms.control?.latency_ms ? arms.cache.latency_ms / arms.control.latency_ms - 1 : null;

  const decide = async (action: "approve" | "keep-paused") => {
    const name = by.trim() || "you";
    saveName(name);
    setBusy(true);
    try {
      await api.act(id, action, name);
      toast.success(action === "approve" ? "Shipped to everyone" : "Kept paused", {
        description: action === "approve" ? "The new code is now Flagsmith's default." : "Everyone stays on the old code.",
      });
      onDecided();
    } catch (err) {
      toast.error((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <section className="rounded-md border border-l-2 border-l-warn bg-card p-5 sm:p-6">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Moon className="size-3.5 text-warn" />
        {/* on home the section title already says it */}
        {!showLink && <span className="font-medium text-warn">Needs you ·</span>}
        {pause && <span title={fullTime(pause.at)}>Paused {ago(pause.at, now)}</span>}
        {showLink && <a href={`#/experiments/${id}`} className="ml-auto inline-flex items-center gap-1 hover:text-foreground">See the night<ArrowRight className="size-3" /></a>}
      </div>
      <h2 className="mt-3 text-lg font-semibold leading-snug sm:text-xl">
        {!pause ? `${e.name} is paused.`
          : pause.kind === "paused" ? `Spanlift pulled the new code off ${count(pause.users_moved)} users, on its own.`
          : `${pause.by} pulled the new code off ${count(pause.users_moved)} users.`}
      </h2>
      {showLink && <p className="mt-1 text-sm text-muted-foreground">{e.name}</p>}

      <dl className="mt-5 grid grid-cols-1 gap-4 border-y py-4 sm:grid-cols-3">
        <Fact label="Users with errors" value={cacheErr != null && ctrlErr != null ? `${pct(cacheErr)} new, ${pct(ctrlErr)} old` : "not yet"} tone={cacheErr != null && ctrlErr != null && cacheErr > ctrlErr ? "bad" : undefined} />
        <Fact label="Speed per user" value={lift == null ? "not yet" : `${Math.abs(lift * 100).toFixed(0)}% ${lift < 0 ? "faster" : "slower"}`} tone={lift == null ? undefined : lift < 0 ? "good" : "bad"} />
        <Fact label="Flagsmith's verdict" value={verdict ? verdictLine(verdict) : "not yet"} />
      </dl>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Input value={by} onChange={(ev) => setBy(ev.target.value)} maxLength={60} autoComplete="name" placeholder="Your name" aria-label="Decided by" className="h-9 w-40" />
        <div className="ml-auto flex gap-2">
          <Button variant={isOldBetter ? "default" : "outline"} disabled={isBusy || REPLAY} title={REPLAY ? REPLAY_NOTE : undefined} onClick={() => decide("keep-paused")}>Keep paused</Button>
          {isOldBetter ? (
            <AlertDialog>
              <AlertDialogTrigger asChild><Button variant="outline" disabled={isBusy || REPLAY} title={REPLAY ? REPLAY_NOTE : undefined}>Approve anyway</Button></AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Flagsmith says the old code is better</AlertDialogTitle>
                  <AlertDialogDescription>On {verdict!.metric}, {verdictLine(verdict!)}. Approving makes the new code the default for everyone anyway.</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Go back</AlertDialogCancel>
                  <AlertDialogAction onClick={() => decide("approve")}>Approve anyway</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : (
            <Button disabled={isBusy || REPLAY} title={REPLAY ? REPLAY_NOTE : undefined} onClick={() => decide("approve")}>Approve rollout</Button>
          )}
        </div>
      </div>
    </section>
  );
}
