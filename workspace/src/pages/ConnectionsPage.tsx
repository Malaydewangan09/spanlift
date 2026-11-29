import { ExternalLink, Send } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Area, AreaChart, XAxis } from "recharts";
import { toast } from "sonner";
import { Page, Panel } from "@/components/Page";
import { Button } from "@/components/ui/button";
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { api, REPLAY, REPLAY_NOTE, type Experiment, type Pipeline, type Settings } from "@/lib/api";
import { count, hhmm, pct, savedName } from "@/lib/format";
import { ago, fullTime, useNow } from "@/lib/time";
import { cn } from "@/lib/utils";

type Health = "ok" | "idle" | "down";
const DOT: Record<Health, string> = { ok: "bg-ok", idle: "bg-muted-foreground/40", down: "bg-warn" };

function Status({ health, children }: { health: Health; children: ReactNode }) {
  return <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><span className={cn("size-1.5 rounded-full", DOT[health])} />{children}</span>;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2 text-[13px]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right">{children}</dd>
    </div>
  );
}

function Card({ title, sub, status, children, footer }: { title: string; sub: string; status: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <Panel className="flex flex-col">
      <div className="flex items-start justify-between gap-3 border-b px-4 py-3">
        <div><h3 className="text-[13px] font-medium">{title}</h3><p className="mt-0.5 text-xs text-muted-foreground">{sub}</p></div>
        {status}
      </div>
      <dl className="flex-1 divide-y px-4">{children}</dl>
      {footer && <div className="flex justify-end gap-2 border-t bg-muted/40 px-4 py-2.5">{footer}</div>}
    </Panel>
  );
}

const pipeConfig = {
  requests: { label: "Requests", color: "var(--chart-1)" },
  errors: { label: "Errors", color: "var(--warn)" },
} satisfies ChartConfig;

/** Every part of the system Spanlift depends on, with its live state. */
export function ConnectionsPage({ settings, pipeline, experiments }: { settings: Settings; pipeline: Pipeline; experiments: Experiment[] }) {
  const now = useNow(5_000);
  const [isSending, setSending] = useState(false);
  const isRunning = experiments.some((e) => e.status === "running");
  const lastAge = pipeline.last_event_at ? (now - Date.parse(pipeline.last_event_at)) / 60000 : Infinity;
  // after a pause nobody is enrolled, so silence is only a fault while an experiment runs
  const pipeHealth: Health = !isRunning ? "idle" : lastAge <= 2 ? "ok" : "down";
  const t = pipeline.totals_last_minute;
  const d = settings.defaults;

  const test = async () => {
    setSending(true);
    try { await api.testTelegram(savedName() || "you"); toast.success("Test message sent", { description: "Check the Spanlift chat in Telegram." }); }
    catch (e) { toast.error((e as Error).message); }
    finally { setSending(false); }
  };

  return (
    <Page wide title="Connections" description={`Spanlift ${settings.version} · self-hosted. Everything below is read live from the controller.`}>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Flagsmith" sub="Experiments, results and the pause itself" status={<Status health={settings.flagsmith.connected ? "ok" : "down"}>{settings.flagsmith.connected ? "Connected" : "Unreachable"}</Status>}
          footer={<Button variant="outline" size="sm" asChild><a href={settings.flagsmith.url} target="_blank" rel="noreferrer">Open Flagsmith<ExternalLink /></a></Button>}>
          <Row label="URL"><span className="font-mono text-xs">{settings.flagsmith.url}</span></Row>
          <Row label="Project">{settings.flagsmith.project_name}</Row>
          <Row label="Environment">{settings.flagsmith.environment_name}</Row>
          <Row label="Results refreshed"><span title={settings.flagsmith.results_refreshed_at ? fullTime(settings.flagsmith.results_refreshed_at) : undefined}>{settings.flagsmith.results_refreshed_at ? ago(settings.flagsmith.results_refreshed_at, now) : "not yet"}</span></Row>
        </Card>

        <Card title="Telegram" sub="Where the morning brief arrives, with buttons to decide"
          status={<Status health={settings.telegram.linked ? "ok" : settings.telegram.configured ? "down" : "idle"}>{settings.telegram.linked ? "Linked" : settings.telegram.configured ? "Waiting for /link" : "Not set up"}</Status>}
          footer={<Button variant="outline" size="sm" disabled={!settings.telegram.linked || isSending || REPLAY} title={REPLAY ? REPLAY_NOTE : undefined} onClick={test}><Send />Send test message</Button>}>
          <Row label="Bot token">{settings.telegram.configured ? "set in .env" : "missing, set TELEGRAM_BOT_TOKEN"}</Row>
          <Row label="Chat">{settings.telegram.linked ? "linked to one private chat" : "send the /link code from the controller log"}</Row>
          <Row label="Who can decide">only the linked chat</Row>
        </Card>

        <Panel className="lg:col-span-2">
          <div className="flex items-start justify-between gap-3 border-b px-4 py-3">
            <div>
              <h3 className="text-[13px] font-medium">Traffic pipeline</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">Your service's traces, through the Spanlift collector, into Flagsmith as events. Last {pipeline.window_minutes} minutes.</p>
            </div>
            <Status health={pipeHealth}>{pipeHealth === "ok" ? "Receiving" : pipeHealth === "down" ? "No events for over 2 minutes" : "Idle"}</Status>
          </div>
          <div className="grid gap-6 px-4 py-4 md:grid-cols-[14rem_1fr]">
            <dl className="divide-y">
              <Row label="Requests, last minute"><span className="tabular-nums">{count(t.requests)}</span></Row>
              <Row label="Errors, last minute"><span className="tabular-nums">{count(t.errors)}{t.requests ? ` (${pct(t.errors / t.requests)})` : ""}</span></Row>
              <Row label="New users enrolled"><span className="tabular-nums">{count(t.exposures)}</span></Row>
              <Row label="Last event"><span title={pipeline.last_event_at ? fullTime(pipeline.last_event_at) : undefined}>{pipeline.last_event_at ? `${hhmm(pipeline.last_event_at)}, ${ago(pipeline.last_event_at, now)}` : "none yet"}</span></Row>
            </dl>
            <div className="min-w-0">
              {pipeline.per_minute.length > 1 ? (
                <ChartContainer config={pipeConfig} className="aspect-auto h-40 w-full">
                  <AreaChart data={pipeline.per_minute} margin={{ top: 4, left: 0, right: 0 }}>
                    <defs>
                      <linearGradient id="fill-req" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.18} /><stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} /></linearGradient>
                    </defs>
                    <XAxis dataKey="minute" tickFormatter={hhmm} tickLine={false} axisLine={false} minTickGap={48} tick={{ fontSize: 11 }} />
                    <ChartTooltip content={<ChartTooltipContent labelFormatter={(_, p) => hhmm(p[0]?.payload.minute)} />} />
                    <Area dataKey="requests" type="monotone" stroke="var(--color-requests)" strokeWidth={1.5} fill="url(#fill-req)" isAnimationActive={false} />
                    <Area dataKey="errors" type="monotone" stroke="var(--color-errors)" strokeWidth={1.5} fill="none" isAnimationActive={false} />
                  </AreaChart>
                </ChartContainer>
              ) : <div className="flex h-40 items-center justify-center text-[13px] text-muted-foreground">No traffic in the window yet.</div>}
              {pipeHealth === "idle" && <p className="mt-2 text-xs text-muted-foreground">No experiment is enrolling users, so nothing is sent to Flagsmith. That is expected after a pause.</p>}
            </div>
          </div>
        </Panel>

        <Card title="Guardrail defaults" sub={d.source === "flagsmith" ? "From Flagsmith remote config spanlift_guardrail. Each experiment can change its own." : "Used for new experiments. Each experiment can change its own."} status={<Status health="ok">Active</Status>}>
          <Row label="Watch"><span className="font-mono text-xs">{d.metric}</span></Row>
          <Row label="Pause when Flagsmith is">{pct(d.threshold, 0)} sure errors rose</Row>
          <Row label="Wait for">{count(d.min_sample)} users per group</Row>
          <Row label="Check Flagsmith every">{Math.round(d.poll_interval_seconds / 60)} min {d.poll_interval_seconds % 60 ? `${d.poll_interval_seconds % 60} s` : ""}</Row>
        </Card>

        <Card title="Rollout" sub="What Spanlift is allowed to change" status={<Status health={settings.autopause?.enabled === false ? "idle" : "ok"}>{settings.autopause?.enabled === false ? "Auto-pause off" : "Human approval"}</Status>}>
          <Row label="Pause an experiment">{settings.autopause?.enabled === false ? "off, Spanlift only watches" : "on its own, rollout to 0%"}</Row>
          {settings.autopause && <Row label="Auto-pause switch">{settings.autopause.source === "flagsmith" ? "Flagsmith flag spanlift_autopause" : "controller env"}</Row>}
          <Row label="Ship the new code">only after a person approves</Row>
          <Row label="Accounts">none, decisions are signed with a typed name</Row>
        </Card>
      </div>
    </Page>
  );
}
