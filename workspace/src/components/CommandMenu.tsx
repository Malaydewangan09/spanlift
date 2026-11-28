import { Activity, FlaskConical, Inbox, Plug, Send, Wrench } from "lucide-react";
import { useEffect } from "react";
import { toast } from "sonner";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { api, REPLAY, type Experiment } from "@/lib/api";
import { savedName, STATUS_LABEL } from "@/lib/format";
import { href } from "@/lib/route";

/** ⌘K: jump anywhere, or run the one action that is safe from a keyboard. */
export function CommandMenu({ open, onOpenChange, experiments }: { open: boolean; onOpenChange: (v: boolean) => void; experiments: Experiment[] | null }) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); onOpenChange(!open); }
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [open, onOpenChange]);

  const go = (to: string) => { location.hash = to; onOpenChange(false); };
  const test = async () => {
    onOpenChange(false);
    try { await api.testTelegram(savedName() || "you"); toast.success("Test message sent to Telegram"); }
    catch (e) { toast.error((e as Error).message); }
  };

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search Spanlift" description="Jump to a page or an experiment">
      <CommandInput placeholder="Search experiments and pages…" />
      <CommandList>
        <CommandEmpty>Nothing matches.</CommandEmpty>
        <CommandGroup heading="Go to">
          <CommandItem onSelect={() => go(href.overview)}><Inbox />Inbox</CommandItem>
          <CommandItem onSelect={() => go(href.experiments)}><FlaskConical />Experiments</CommandItem>
          <CommandItem onSelect={() => go(href.activity)}><Activity />Activity</CommandItem>
          <CommandItem onSelect={() => go(href.connections)}><Plug />Connections</CommandItem>
          <CommandItem onSelect={() => go(href.setup)}><Wrench />Set up a service</CommandItem>
        </CommandGroup>
        {experiments && experiments.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Experiments">
              {experiments.map((e) => (
                <CommandItem key={e.id} value={`${e.name} ${e.feature}`} onSelect={() => go(href.experiment(e.id))}>
                  <FlaskConical />{e.name}<span className="ml-auto text-xs text-muted-foreground">{STATUS_LABEL[e.status]}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}
        <CommandSeparator />
        <CommandGroup heading="Actions">
          <CommandItem onSelect={test} disabled={REPLAY}><Send />Send a Telegram test message{REPLAY && <span className="ml-auto text-xs text-muted-foreground">replay</span>}</CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
