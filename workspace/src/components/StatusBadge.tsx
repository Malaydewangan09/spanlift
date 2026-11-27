import { Badge } from "@/components/ui/badge";
import type { Status } from "@/lib/api";
import { STATUS_LABEL } from "@/lib/format";
import { cn } from "@/lib/utils";

const TONE: Record<Status, string> = {
  created: "bg-muted text-muted-foreground",
  running: "bg-lilac-soft text-lilac-ink",
  paused: "bg-warn-soft text-warn",
  waiting: "bg-warn-soft text-warn",
  rolled_out: "bg-ok-soft text-ok",
  kept_paused: "bg-muted text-muted-foreground",
  completed: "bg-muted text-muted-foreground",
};

export function StatusBadge({ status }: { status: Status }) {
  return (
    <Badge variant="outline" className={cn("gap-1.5 rounded-full border-transparent px-2.5 py-1 font-semibold", TONE[status])}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {STATUS_LABEL[status] ?? status}
    </Badge>
  );
}
