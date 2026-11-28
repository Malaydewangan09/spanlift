import { Settings2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { api, REPLAY, REPLAY_NOTE, type Guardrail } from "@/lib/api";
import { savedName } from "@/lib/format";

// metrics the seed attaches to the experiment that mean "users got hurt"; the controller rejects any that are not attached
const METRICS = [
  { value: "request_error", label: "Users with errors" },
  { value: "slow_request", label: "Users with slow requests" },
];

export function GuardrailDialog({ id, guardrail, onSaved }: { id: string; guardrail: Guardrail; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [metric, setMetric] = useState(guardrail.metric);
  const [threshold, setThreshold] = useState(Math.round(guardrail.threshold * 100));
  const [minSample, setMinSample] = useState(String(guardrail.min_sample));
  const [isSaving, setSaving] = useState(false);

  const reset = (isOpen: boolean) => {
    if (isOpen) { setMetric(guardrail.metric); setThreshold(Math.round(guardrail.threshold * 100)); setMinSample(String(guardrail.min_sample)); }
    setOpen(isOpen);
  };

  const min = Number(minSample);
  const isValid = Number.isInteger(min) && min >= 50;

  const save = async () => {
    setSaving(true);
    try {
      await api.setGuardrail(id, { metric, threshold: threshold / 100, min_sample: min, by: savedName() || "you" });
      toast.success("Guardrail saved", { description: `Pauses at ${threshold}% sure, after ${min.toLocaleString("en")} users per group.` });
      setOpen(false);
      onSaved();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" className="size-7 text-muted-foreground" aria-label="Guardrail settings" disabled={REPLAY} title={REPLAY ? REPLAY_NOTE : undefined}><Settings2 /></Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Guardrail</DialogTitle>
          <DialogDescription>When Spanlift steps in for this experiment. It never rolls out on its own.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-6 py-2">
          <div className="grid gap-2">
            <Label>Watch</Label>
            <Select value={metric} onValueChange={setMetric}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {METRICS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label} <span className="font-mono text-xs text-muted-foreground">{m.value}</span></SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-3">
            <div className="flex items-baseline justify-between">
              <Label>Pause when Flagsmith is this sure it got worse</Label>
              <span className="font-mono text-sm tabular-nums">{threshold}%</span>
            </div>
            <Slider value={[threshold]} min={50} max={99} step={1} onValueChange={([v]) => setThreshold(v)} aria-label="Threshold" />
            <p className="text-xs text-muted-foreground">Lower pauses sooner and more often. 95% is a common bar.</p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="min-sample">Wait for at least this many users per group</Label>
            <Input id="min-sample" inputMode="numeric" value={minSample} onChange={(e) => setMinSample(e.target.value.replace(/\D/g, ""))} aria-invalid={!isValid} />
            {!isValid && <p className="text-xs text-destructive">Use 50 or more. Fewer users and one unlucky request can trip it.</p>}
          </div>
        </div>
        <DialogFooter>
          <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
          <Button onClick={save} disabled={!isValid || isSaving}>Save guardrail</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
