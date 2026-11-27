import { Badge } from "@/components/ui/badge";
import type { Status } from "@/lib/api";
import { STATUS_LABEL } from "@/lib/format";
import { cn } from "@/lib/utils";

const DOT: Record<Status, string> = {
  created: "bg-muted-foreground/50",
  running: "bg-lilac",
  paused: "bg-warn",
  waiting: "bg-warn",
  rolled_out: "bg-ok",
  kept_paused: "bg-muted-foreground/50",
  completed: "bg-muted-foreground/50",
};

export function StatusBadge({ status }: { status: Status }) {
  return (
    <Badge variant="outline" className="gap-1.5 px-1.5 text-muted-foreground">
      <span className={cn("size-1.5 rounded-full", DOT[status], status === "waiting" && "animate-pulse")} aria-hidden />
      {STATUS_LABEL[status] ?? status}
    </Badge>
  );
}
