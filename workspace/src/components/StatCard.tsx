import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface Props {
  label: string;
  value: string;
  unit?: string;
  badge?: { text: string; icon?: ReactNode; tone?: "bad" | "good" };
  lead?: string;
  note?: string;
}

/** The stat card from shadcn's dashboard-01 block. */
export function StatCard({ label, value, unit, badge, lead, note }: Props) {
  return (
    <Card className="@container/card bg-gradient-to-t from-primary/5 to-card shadow-xs">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl font-semibold tabular-nums @[250px]/card:text-3xl">
          {value}
          {unit && value !== "not yet" && <span className="ml-1 text-base font-normal text-muted-foreground">{unit}</span>}
        </CardTitle>
        {badge && (
          <CardAction>
            <Badge variant="outline" className={cn(badge.tone === "bad" && "text-warn", badge.tone === "good" && "text-ok")}>
              {badge.icon}
              {badge.text}
            </Badge>
          </CardAction>
        )}
      </CardHeader>
      {(lead || note) && (
        <CardFooter className="flex-col items-start gap-1.5 text-sm">
          {lead && <div className="line-clamp-1 font-medium">{lead}</div>}
          {note && <div className="text-muted-foreground">{note}</div>}
        </CardFooter>
      )}
    </Card>
  );
}
