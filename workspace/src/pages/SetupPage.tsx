import { Check, Copy } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Page, Panel } from "@/components/Page";
import { Button } from "@/components/ui/button";
import type { Pipeline } from "@/lib/api";
import { count } from "@/lib/format";
import { ago, useNow } from "@/lib/time";
import { cn } from "@/lib/utils";

const PROVIDER = `// One small provider: evaluate the experiment flag through OpenFeature,
// so the variant lands on the request's trace.
openfeature.SetProviderAndWait(&experimentProvider{lookup: flagsmithLookup(fs)})
openfeature.AddHooks(otelhook.NewTracesHook(
  otelhook.WithTracesAttributeSetter(experimentID)))

arm := flags.String(ctx, "price_cache", "control",
  openfeature.NewEvaluationContext(userID, nil))`;

const EXPORT = `# Point your service's OpenTelemetry exporter at the Spanlift collector.
OTEL_EXPORTER_OTLP_ENDPOINT=http://collector:4318
OTEL_SERVICE_NAME=price-api`;

const COLLECTOR = `exporters:
  flagsmith:
    endpoint: \${env:FLAGSMITH_API_URL}
    environment_key: \${env:FLAGSMITH_ENVIRONMENT_KEY}
    feature: price_cache
    slow_threshold: 300ms`;

function Code({ children }: { children: string }) {
  const [isCopied, setCopied] = useState(false);
  const copy = async () => { await navigator.clipboard.writeText(children); setCopied(true); setTimeout(() => setCopied(false), 1500); };
  return (
    <div className="group relative mt-3 overflow-hidden rounded-md border bg-muted/50">
      <pre className="overflow-x-auto p-3.5 font-mono text-xs leading-relaxed">{children}</pre>
      <Button variant="ghost" size="icon" className="absolute right-1.5 top-1.5 size-7 opacity-0 transition-opacity group-hover:opacity-100" onClick={copy} aria-label="Copy">
        {isCopied ? <Check className="text-ok" /> : <Copy />}
      </Button>
    </div>
  );
}

function Step({ n, title, isDone, children }: { n: number; title: string; isDone?: boolean; children: ReactNode }) {
  return (
    <li className="relative grid grid-cols-[1.75rem_1fr] gap-4 pb-8 last:pb-0">
      <span className={cn("flex size-7 items-center justify-center rounded-full border bg-background font-mono text-xs", isDone && "border-ok bg-ok-soft text-ok")}>{isDone ? <Check className="size-3.5" /> : n}</span>
      <div className="min-w-0 pt-1">
        <h3 className="text-[13px] font-medium">{title}</h3>
        <div className="mt-1 text-[13px] text-muted-foreground">{children}</div>
      </div>
    </li>
  );
}

/** How to put Spanlift in front of your own service. The last step checks itself against live traffic. */
export function SetupPage({ pipeline }: { pipeline: Pipeline | null }) {
  const now = useNow(5_000);
  const last = pipeline?.last_event_at;
  const isReceiving = !!last && now - Date.parse(last) < 15 * 60_000;

  return (
    <Page title="Set up a service" description="Three steps to let Flagsmith judge a backend change on real latency and errors. Zero Spanlift SDKs in your code.">
      <Panel className="p-6">
        <ol>
          <Step n={1} title="Evaluate the flag through OpenFeature">
            Your service already uses Flagsmith. Add the small OpenFeature provider Spanlift ships and the OpenTelemetry hook, so each request's trace carries its experiment and variant.
            <Code>{PROVIDER}</Code>
          </Step>
          <Step n={2} title="Send traces to the Spanlift collector">
            The collector runs a Flagsmith exporter. It turns each traced request into latency, error and exposure events for the user who made it.
            <Code>{EXPORT}</Code>
            <Code>{COLLECTOR}</Code>
          </Step>
          <Step n={3} title="Create an experiment in Flagsmith" isDone={isReceiving}>
            Add <span className="font-mono text-xs text-foreground">request_latency_ms</span> as the primary metric and <span className="font-mono text-xs text-foreground">request_error</span> with "should not increase". Start it, and Spanlift begins watching on its next check.
            <div className={cn("mt-3 flex items-center gap-2 rounded-md border px-3 py-2 text-xs", isReceiving ? "border-ok/30 bg-ok-soft text-ok" : "text-muted-foreground")}>
              <span className={cn("size-1.5 rounded-full", isReceiving ? "bg-ok" : "animate-pulse bg-muted-foreground/50")} />
              {isReceiving
                ? `Flagsmith has events from your service. Last one ${ago(last!, now)}${pipeline!.totals_last_minute.requests ? `, ${count(pipeline!.totals_last_minute.requests)} requests in the last minute` : ""}.`
                : "Waiting for the first events from your service."}
            </div>
          </Step>
        </ol>
      </Panel>
    </Page>
  );
}
