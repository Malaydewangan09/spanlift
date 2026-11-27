import { Line, LineChart, ReferenceLine, YAxis } from "recharts";
import { GuardrailDialog } from "@/components/GuardrailDialog";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer } from "@/components/ui/chart";
import { Progress } from "@/components/ui/progress";
import type { Decision, Guardrail } from "@/lib/api";
import { count, hhmm, pct } from "@/lib/format";
import { cn } from "@/lib/utils";

const stepsConfig = { risk: { label: "Chance errors rose", color: "var(--chart-1)" } } satisfies ChartConfig;

interface Props {
  id: string;
  guardrail: Guardrail;
  risk: number | null;
  resultsAsOf?: string;
  checks: Decision[];
  onSaved: () => void;
}

export function GuardrailCard({ id, guardrail: g, risk, resultsAsOf, checks, onSaved }: Props) {
  const isOver = risk != null && risk >= g.threshold;
  // checks before Flagsmith had results carry no risk, plotting them as 0 would invent a calm start
  const measured = checks.filter((c) => c.risk != null).map((c) => ({ at: c.at, risk: c.risk }));

  return (
    <Card className="@container/card">
      <CardHeader>
        <CardDescription>Chance errors rose</CardDescription>
        <CardTitle className={cn("text-2xl font-semibold tabular-nums @[250px]/card:text-3xl", isOver && "text-warn")}>{pct(risk, 0)}</CardTitle>
        <CardAction><GuardrailDialog id={id} guardrail={g} onSaved={onSaved} /></CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="relative">
          <Progress value={Math.min(100, (risk ?? 0) * 100)} className={cn("h-1.5", isOver ? "[&>*]:bg-warn" : "[&>*]:bg-chart-1")} aria-label="Chance errors rose" />
          <span className="absolute -top-1 h-3.5 w-px bg-foreground/60" style={{ left: `${g.threshold * 100}%` }} aria-hidden />
        </div>
        <p className="text-xs text-muted-foreground">Pauses at {pct(g.threshold, 0)} on <span className="font-mono">{g.metric}</span>, after {count(g.min_sample)} users per group.</p>
        {measured.length >= 2 && (
          <ChartContainer config={stepsConfig} className="aspect-auto h-12 w-full">
            <LineChart data={measured} margin={{ top: 4, bottom: 4, left: 0, right: 0 }}>
              <YAxis domain={[0, 1]} hide />
              <ReferenceLine y={g.threshold} stroke="var(--warn)" strokeOpacity={0.6} strokeDasharray="3 3" />
              <Line dataKey="risk" type="stepAfter" stroke="var(--color-risk)" strokeWidth={1.5} dot={false} isAnimationActive={false} />
            </LineChart>
          </ChartContainer>
        )}
      </CardContent>
      {resultsAsOf && <CardFooter className="text-xs text-muted-foreground">Flagsmith results as of {hhmm(resultsAsOf)}. They refresh every 5 minutes at most.</CardFooter>}
    </Card>
  );
}
