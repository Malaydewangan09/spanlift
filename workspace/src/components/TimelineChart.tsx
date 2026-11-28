import { Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, ReferenceArea, ReferenceLine, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Slider } from "@/components/ui/slider";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Decision, TimelinePoint } from "@/lib/api";
import { count, hhmm, pct } from "@/lib/format";
import { cn } from "@/lib/utils";

type Metric = "errors" | "latency";
type Row = { minute: string; cache?: number; control?: number; cacheErr: number; controlErr: number };

const config = {
  cache: { label: "New code", color: "var(--chart-1)" },
  control: { label: "Old code", color: "var(--chart-2)" },
} satisfies ChartConfig;

const STEP_MS = 450;

interface Props {
  timeline: TimelinePoint[];
  decisions: Decision[];
  pausedAt?: string;
  usersMoved?: number;
}

export function TimelineChart({ timeline, decisions, pausedAt, usersMoved }: Props) {
  const [metric, setMetric] = useState<Metric>("errors");
  const [cursor, setCursor] = useState<number | null>(null);
  const [isPlaying, setPlaying] = useState(false);

  const rows = useMemo<Row[]>(() => {
    const byMinute = new Map<string, Row>();
    for (const p of timeline) {
      const row = byMinute.get(p.minute) ?? { minute: p.minute, cacheErr: 0, controlErr: 0 };
      const rate = p.requests ? (p.errors / p.requests) * 100 : 0;
      row[p.arm] = metric === "errors" ? rate : p.latency_ms;
      row[p.arm === "cache" ? "cacheErr" : "controlErr"] = rate;
      byMinute.set(p.minute, row);
    }
    return [...byMinute.values()].sort((a, b) => Date.parse(a.minute) - Date.parse(b.minute));
  }, [timeline, metric]);

  const last = rows.length - 1;
  // the controller may send minutes and decision times with different offsets, so compare instants, not strings
  const pauseIndex = pausedAt ? rows.findIndex((r) => Date.parse(r.minute) + 60_000 > Date.parse(pausedAt)) : -1;

  useEffect(() => {
    if (!isPlaying) return;
    const t = setInterval(() => setCursor((c) => {
      const next = (c ?? -1) + 1;
      if (next >= last) setPlaying(false);
      return Math.min(next, last);
    }), STEP_MS);
    return () => clearInterval(t);
  }, [isPlaying, last]);

  const isReplay = cursor != null;
  const shown = isReplay ? rows.map((r, i) => (i <= cursor ? r : { ...r, cache: undefined, control: undefined })) : rows;
  const showPause = pauseIndex >= 0 && (!isReplay || cursor >= pauseIndex);
  const unit = metric === "errors" ? "%" : " ms";

  const at = isReplay ? rows[cursor] : undefined;
  const minuteEnd = at ? Date.parse(at.minute) + 60_000 : 0;
  const known = at ? [...decisions].reverse().find((d) => d.risk != null && Date.parse(d.at) < minuteEnd) : undefined;
  const caption = !at ? "" :
    pauseIndex >= 0 && cursor! >= pauseIndex ? `Spanlift paused the experiment.${usersMoved ? ` ${count(usersMoved)} users are back on the old code.` : ""} Nobody was paged.`
    : at.cacheErr > 2 && at.cacheErr > at.controlErr * 2.5 ? "Errors spike on the new code. The average hides it, Spanlift does not."
    : known ? `Flagsmith is ${pct(known.risk, 0)} sure errors rose. Spanlift keeps watching.`
    : "Half the users are on the new code. Flagsmith has no results yet.";

  const play = () => { if (cursor == null || cursor >= last) setCursor(0); setPlaying(true); };

  return (
    <Card className="@container/card rounded-md shadow-none">
      <CardHeader>
        <CardTitle>Minute by minute</CardTitle>
        <CardDescription>
          <span className="hidden @[540px]/card:block">{metric === "errors" ? "Share of requests that failed, per group." : "Mean request latency, per group."}</span>
          <span className="@[540px]/card:hidden">{metric === "errors" ? "Failed requests" : "Latency"}</span>
        </CardDescription>
        <CardAction>
          <Tabs value={metric} onValueChange={(v) => setMetric(v as Metric)}>
            <TabsList>
              <TabsTrigger value="errors">Failed requests</TabsTrigger>
              <TabsTrigger value="latency">Latency</TabsTrigger>
            </TabsList>
          </Tabs>
        </CardAction>
      </CardHeader>
      <CardContent className="px-2 pt-2 sm:px-6">
        {rows.length < 2 ? (
          <p className="py-20 text-center text-sm text-muted-foreground">Not enough minutes yet.</p>
        ) : (
          <>
            <ChartContainer config={config} className="aspect-auto h-[260px] w-full">
              <AreaChart data={shown} margin={{ left: 0, right: 8, top: 8 }}>
                <defs>
                  {(["cache", "control"] as const).map((k) => (
                    <linearGradient key={k} id={`fill-${k}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={`var(--color-${k})`} stopOpacity={k === "cache" ? 0.35 : 0.2} />
                      <stop offset="95%" stopColor={`var(--color-${k})`} stopOpacity={0.02} />
                    </linearGradient>
                  ))}
                </defs>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="minute" tickFormatter={hhmm} tickLine={false} axisLine={false} tickMargin={8} minTickGap={32} />
                <YAxis width={44} tickLine={false} axisLine={false} tickFormatter={(v: number) => `${v.toFixed(metric === "errors" && v < 10 && v % 1 ? 1 : 0)}${unit}`} />
                {showPause && pauseIndex < last && <ReferenceArea x1={rows[pauseIndex].minute} x2={rows[last].minute} fill="var(--warn)" fillOpacity={0.06} strokeOpacity={0} />}
                {showPause && <ReferenceLine x={rows[pauseIndex].minute} stroke="var(--warn)" strokeDasharray="3 3" label={{ value: "paused", position: "insideTopRight", fill: "var(--warn)", fontSize: 11 }} />}
                <ChartTooltip
                  cursor={false}
                  content={<ChartTooltipContent indicator="dot" labelFormatter={(_, p) => hhmm(p[0]?.payload.minute)} formatter={(v, name, item) => (
                    <div className="flex w-full items-center justify-between gap-4">
                      <span className="flex items-center gap-1.5 text-muted-foreground"><i className="size-2 rounded-[2px]" style={{ background: item.color }} />{config[name as keyof typeof config]?.label}</span>
                      <span className="font-mono tabular-nums">{Number(v).toFixed(metric === "errors" ? 2 : 1)}{unit}</span>
                    </div>
                  )} />}
                />
                <Area dataKey="control" type="monotone" stroke="var(--color-control)" fill="url(#fill-control)" isAnimationActive={!isReplay} />
                <Area dataKey="cache" type="monotone" stroke="var(--color-cache)" fill="url(#fill-cache)" isAnimationActive={!isReplay} />
              </AreaChart>
            </ChartContainer>

            <div className="mt-4 flex flex-col gap-3 rounded-lg border bg-muted/30 p-3 sm:flex-row sm:items-center">
              <div className="flex items-center gap-2">
                {isPlaying
                  ? <Button size="sm" variant="outline" onClick={() => setPlaying(false)}><Pause />Pause</Button>
                  : <Button size="sm" variant="outline" onClick={play}><Play />{isReplay ? "Play" : "Replay the night"}</Button>}
                {isReplay && <Button size="icon" variant="ghost" className="size-8" onClick={() => { setPlaying(false); setCursor(null); }} aria-label="Show the whole run"><RotateCcw /></Button>}
              </div>
              {isReplay ? (
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span className={cn("font-mono text-sm tabular-nums", showPause && "text-warn")}>{hhmm(at!.minute)}</span>
                  <Slider value={[cursor]} min={0} max={last} step={1} onValueChange={([v]) => { setPlaying(false); setCursor(v); }} className="w-32 shrink-0 sm:w-40" aria-label="Minute" />
                  <p className="min-w-0 text-sm text-muted-foreground" aria-live="polite">{caption}</p>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Watch the run unfold the way Spanlift saw it, one minute at a time.</p>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
