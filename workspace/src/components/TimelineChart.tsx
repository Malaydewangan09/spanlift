import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { TimelinePoint } from "@/lib/api";
import { hhmm } from "@/lib/format";

type Metric = "errors" | "latency";

const config = {
  cache: { label: "New code", color: "var(--chart-1)" },
  control: { label: "Old code", color: "var(--chart-2)" },
} satisfies ChartConfig;

export function TimelineChart({ timeline, pausedAt }: { timeline: TimelinePoint[]; pausedAt?: string }) {
  const [metric, setMetric] = useState<Metric>("errors");

  const rows = useMemo(() => {
    const byMinute = new Map<string, { minute: string; cache?: number; control?: number }>();
    for (const p of timeline) {
      const row = byMinute.get(p.minute) ?? { minute: p.minute };
      row[p.arm] = metric === "errors" ? (p.requests ? (p.errors / p.requests) * 100 : 0) : p.latency_ms;
      byMinute.set(p.minute, row);
    }
    return [...byMinute.values()].sort((a, b) => a.minute.localeCompare(b.minute));
  }, [timeline, metric]);

  const pauseMinute = pausedAt ? rows.find((r) => r.minute >= pausedAt.slice(0, 16))?.minute : undefined;
  const unit = metric === "errors" ? "%" : " ms";

  return (
    <Card>
      <CardHeader>
        <CardTitle>Minute by minute</CardTitle>
        <CardDescription className="hidden sm:block">{metric === "errors" ? "Share of requests that failed, per group." : "Mean request latency, per group."}</CardDescription>
        <CardAction>
          <Tabs value={metric} onValueChange={(v) => setMetric(v as Metric)}>
            <TabsList>
              <TabsTrigger value="errors">Failed requests</TabsTrigger>
              <TabsTrigger value="latency">Latency</TabsTrigger>
            </TabsList>
          </Tabs>
        </CardAction>
      </CardHeader>
      <CardContent>
        {rows.length < 2 ? (
          <p className="py-16 text-center text-sm text-muted-foreground">Not enough minutes yet.</p>
        ) : (
          <ChartContainer config={config} className="aspect-auto h-80 w-full">
            <LineChart data={rows} margin={{ left: 4, right: 12, top: 16 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="minute" tickFormatter={hhmm} tickLine={false} axisLine={false} minTickGap={40} className="font-mono" />
              <YAxis width={52} tickLine={false} axisLine={false} tickFormatter={(v: number) => `${v.toFixed(metric === "errors" ? 1 : 0)}${unit}`} className="font-mono" />
              <ChartTooltip
                content={<ChartTooltipContent labelFormatter={(_, p) => hhmm(p[0]?.payload.minute)} formatter={(v, name) => (
                  <div className="flex w-full justify-between gap-4">
                    <span className="text-muted-foreground">{config[name as keyof typeof config]?.label}</span>
                    <span className="font-mono tabular-nums">{Number(v).toFixed(metric === "errors" ? 2 : 1)}{unit}</span>
                  </div>
                )} />}
              />
              {pauseMinute && (
                <ReferenceLine x={pauseMinute} stroke="var(--warn)" strokeDasharray="4 4" label={{ value: "paused", position: "insideTopRight", fill: "var(--warn)", fontSize: 11 }} />
              )}
              <Line dataKey="control" type="linear" stroke="var(--color-control)" strokeWidth={2} dot={false} connectNulls />
              <Line dataKey="cache" type="linear" stroke="var(--color-cache)" strokeWidth={2} dot={false} connectNulls />
              <ChartLegend content={<ChartLegendContent />} />
            </LineChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}
