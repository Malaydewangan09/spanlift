import { Line, LineChart, ReferenceLine, YAxis } from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer } from "@/components/ui/chart";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import type { Decision, Guardrail } from "@/lib/api";
import { count, hhmm, pct } from "@/lib/format";
import { cn } from "@/lib/utils";

const stepsConfig = { risk: { label: "Chance errors rose", color: "var(--lilac-ink)" } } satisfies ChartConfig;

interface Props {
  guardrail: Guardrail;
  risk: number | null;
  resultsAsOf?: string;
  checks: Decision[];
}

export function GuardrailCard({ guardrail: g, risk, resultsAsOf, checks }: Props) {
  const isOver = risk != null && risk >= g.threshold;
  // checks before Flagsmith had results carry no risk, plotting them as 0 would invent a calm start
  const measured = checks.filter((c) => c.risk != null).map((c) => ({ at: c.at, risk: c.risk }));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Guardrail</CardTitle>
        <CardDescription>Spanlift pauses when Flagsmith is {pct(g.threshold, 0)} sure errors rose.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="relative pt-1">
          <Progress value={Math.min(100, (risk ?? 0) * 100)} className={cn("h-2", isOver ? "[&>*]:bg-warn" : "[&>*]:bg-lilac")} aria-label="Chance errors rose" />
          <span className="absolute -top-0.5 h-4 w-0.5 bg-foreground" style={{ left: `${g.threshold * 100}%` }} aria-hidden />
        </div>
        <div className="flex justify-between text-xs text-muted-foreground">
          <span>Chance errors rose: <b className={cn("text-foreground", isOver && "text-warn")}>{pct(risk, 0)}</b></span>
          <span>pauses at {pct(g.threshold, 0)}</span>
        </div>
        {resultsAsOf && <p className="text-xs text-muted-foreground">Flagsmith results as of {hhmm(resultsAsOf)}. They refresh every 5 minutes at most.</p>}

        {measured.length >= 2 && (
          <ChartContainer config={stepsConfig} className="aspect-auto h-16 w-full rounded-md bg-muted">
            <LineChart data={measured} margin={{ top: 6, bottom: 6, left: 0, right: 0 }}>
              <YAxis domain={[0, 1]} hide />
              <ReferenceLine y={g.threshold} stroke="var(--warn)" strokeDasharray="3 3" />
              <Line dataKey="risk" type="stepAfter" stroke="var(--color-risk)" strokeWidth={2} dot={false} isAnimationActive={false} />
            </LineChart>
          </ChartContainer>
        )}

        <Separator />
        <dl className="grid gap-2.5 text-sm">
          {[
            ["Metric", g.metric],
            ["Minimum sample", `${count(g.min_sample)} users per group`],
            ["On trip", "pause, rollout 0%"],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="font-semibold tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}
