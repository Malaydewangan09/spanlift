import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { count, hhmm } from "@/lib/format";

const NAME_KEY = "spanlift.by";
// storage can be blocked in private windows, and the name is only a convenience
const savedName = () => { try { return localStorage.getItem(NAME_KEY) ?? ""; } catch { return ""; } };
const saveName = (v: string) => { try { localStorage.setItem(NAME_KEY, v); } catch { /* ignore */ } };

interface Props {
  id: string;
  pausedAt?: string;
  usersMoved?: number;
  lift: number | null;
  onDecided: () => void;
}

export function DecidePanel({ id, pausedAt, usersMoved, lift, onDecided }: Props) {
  const [by, setBy] = useState(savedName);
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const decide = async (action: "approve" | "keep-paused") => {
    const name = by.trim() || "you";
    saveName(name);
    setBusy(true);
    setError("");
    try {
      await api.decide(id, action, name);
      onDecided();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const speed = lift == null ? "unmeasured" : `${Math.abs(lift * 100).toFixed(0)}% ${lift < 0 ? "faster" : "slower"}`;

  return (
    <Card className="border-warn/40">
      <CardContent className="grid gap-6 md:grid-cols-[1fr_auto] md:items-end">
        <div>
          <h2 className="text-xl font-bold tracking-tight">In the morning, you decide.</h2>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            {pausedAt && usersMoved != null && <>Spanlift paused this at {hhmm(pausedAt)} and moved {count(usersMoved)} users back. </>}
            The new code is {speed}. Approving ends the experiment and makes the new code Flagsmith's default for everyone.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2.5">
          <div className="grid gap-1.5">
            <Label htmlFor="by" className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Decided by</Label>
            <Input id="by" value={by} onChange={(e) => setBy(e.target.value)} maxLength={60} autoComplete="name" placeholder="your name" className="h-10 w-40 bg-card" />
          </div>
          <Button variant="outline" size="lg" disabled={isBusy} onClick={() => decide("keep-paused")}>Keep paused</Button>
          <Button size="lg" disabled={isBusy} onClick={() => decide("approve")} className="font-bold">Approve rollout</Button>
        </div>
        {error && (
          <Alert variant="destructive" className="md:col-span-2">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}
