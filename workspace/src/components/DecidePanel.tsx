import { Moon, Scale } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, type Detail } from "@/lib/api";
import type { Brief } from "@/lib/brief";
import { pct, savedName, saveName } from "@/lib/format";

const verdictLine = (v: NonNullable<Detail["verdict"]>) =>
  v.winner == null ? `No winner yet on ${v.metric}.`
  : `The ${v.winner === "control" ? "old" : "new"} code wins on ${v.metric}, ${pct(v.chance, 0)} chance to be best.`;

/** The morning decision. Spanlift never rolls out on its own, so this is the only way the new code ships. */
export function DecidePanel({ id, brief, verdict, onDecided }: { id: string; brief: Brief; verdict?: Detail["verdict"]; onDecided: () => void }) {
  const isOldBetter = verdict?.winner === "control";
  const [by, setBy] = useState(savedName);
  const [isBusy, setBusy] = useState(false);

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
    } catch (e) {
      toast.error((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Card className="border-warn/30 bg-gradient-to-br from-warn/[0.04] to-card">
      <CardHeader>
        <CardDescription className="flex items-center gap-1.5"><Moon className="size-3.5" />{brief.title}</CardDescription>
        <CardTitle className="text-xl">In the morning, you decide.</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">{brief.body}</p>
        {verdict && (
          <p className="mt-3 flex items-center gap-2 text-sm">
            <Scale className="size-4 text-muted-foreground" />
            <span className="text-muted-foreground">Flagsmith's verdict:</span>
            <span className="font-medium">{verdictLine(verdict)}</span>
          </p>
        )}
      </CardContent>
      <CardFooter className="flex flex-wrap items-end gap-3 border-t pt-6">
        <div className="grid gap-1.5">
          <Label htmlFor="by" className="text-xs text-muted-foreground">Decided by</Label>
          <Input id="by" value={by} onChange={(e) => setBy(e.target.value)} maxLength={60} autoComplete="name" placeholder="your name" className="w-44" />
        </div>
        <div className="ml-auto flex gap-2">
          <Button variant={isOldBetter ? "default" : "outline"} disabled={isBusy} onClick={() => decide("keep-paused")}>Keep paused</Button>
          {isOldBetter ? (
            <AlertDialog>
              <AlertDialogTrigger asChild><Button variant="outline" disabled={isBusy}>Approve anyway</Button></AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Flagsmith says the old code is better</AlertDialogTitle>
                  <AlertDialogDescription>{verdictLine(verdict!)} Approving makes the new code the default for everyone anyway.</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Go back</AlertDialogCancel>
                  <AlertDialogAction onClick={() => decide("approve")}>Approve anyway</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : (
            <Button disabled={isBusy} onClick={() => decide("approve")}>Approve rollout</Button>
          )}
        </div>
      </CardFooter>
    </Card>
  );
}
