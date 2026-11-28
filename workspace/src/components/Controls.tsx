import { CirclePause, CirclePlay } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { api, REPLAY, REPLAY_NOTE, type Action, type Status } from "@/lib/api";
import { count, savedName } from "@/lib/format";

// waiting is resumable in the API, but the morning panel owns that screen: one decision, not three buttons
const RESUMABLE: Status[] = ["paused", "kept_paused"];

/** Priya's own hand on the switch: pause at once, or resume once the fix is in. */
export function Controls({ id, status, usersOnNew, onDone }: { id: string; status: Status; usersOnNew: number; onDone: () => void }) {
  const [isBusy, setBusy] = useState(false);
  if (REPLAY) return <span className="rounded-md border px-2.5 py-1 font-mono text-xs text-muted-foreground" title={REPLAY_NOTE}>replay</span>;

  const run = async (action: Action, ok: string) => {
    setBusy(true);
    try {
      await api.act(id, action, savedName() || "you");
      toast.success(ok);
      onDone();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (status === "running") {
    return (
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant="outline" size="sm" disabled={isBusy}><CirclePause />Pause now</Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Pause this experiment now?</AlertDialogTitle>
            <AlertDialogDescription>
              Rollout goes to 0% and {usersOnNew ? `${count(usersOnNew)} users` : "everyone on the new code"} go back to the old code at once. You can resume it later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep running</AlertDialogCancel>
            <AlertDialogAction onClick={() => run("pause", "Paused. Everyone is on the old code.")}>Pause now</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }
  if (RESUMABLE.includes(status)) {
    return <Button variant="outline" size="sm" disabled={isBusy} onClick={() => run("resume", "Resumed. Half the users are back on the new code.")}><CirclePlay />Resume</Button>;
  }
  return null;
}
