import { useState, type CSSProperties, type ReactNode } from "react";
import { AppSidebar } from "@/components/AppSidebar";
import { CommandMenu } from "@/components/CommandMenu";
import { Controls } from "@/components/Controls";
import { SiteHeader } from "@/components/SiteHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { Toaster } from "@/components/ui/sonner";
import { api, REPLAY, type Experiment } from "@/lib/api";
import { useRoute, type Route } from "@/lib/route";
import { countdown, useNow } from "@/lib/time";
import { usePolled } from "@/lib/usePolled";
import { cn } from "@/lib/utils";
import { ActivityPage } from "@/pages/ActivityPage";
import { ConnectionsPage } from "@/pages/ConnectionsPage";
import { ExperimentPage } from "@/pages/ExperimentPage";
import { ExperimentsPage } from "@/pages/ExperimentsPage";
import { OverviewPage } from "@/pages/OverviewPage";
import { SetupPage } from "@/pages/SetupPage";

function Failure({ error }: { error: Error }) {
  return (
    <div className="mx-auto w-full max-w-4xl px-6 py-8">
      <Alert variant="destructive"><AlertDescription>{error.message} Check that the Spanlift controller is running.</AlertDescription></Alert>
    </div>
  );
}

function Loading() {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-6 py-8">
      <Skeleton className="h-7 w-64" />
      <Skeleton className="h-4 w-96" />
      <Skeleton className="mt-6 h-40 rounded-md" />
      <Skeleton className="h-24 rounded-md" />
    </div>
  );
}

function StatusChip({ experiments }: { experiments: Experiment[] | null }) {
  const now = useNow(1000);
  if (!experiments) return null;
  const waiting = experiments.filter((e) => e.status === "waiting").length;
  const running = experiments.filter((e) => e.status === "running");
  const next = running.map((e) => e.next_check_at).filter(Boolean).sort()[0];
  const left = countdown(next, now);
  const text = waiting ? `${waiting} needs you` : running.length ? `Watching${left ? ` · next check ${left}` : ""}` : "Idle";
  return (
    <span className="inline-flex h-7 items-center gap-2 rounded-md border px-2.5 font-mono text-xs text-muted-foreground">
      <span className={cn("size-1.5 rounded-full", waiting ? "animate-pulse bg-warn" : running.length ? "bg-lilac-ink" : "bg-muted-foreground/40")} />
      {text}
    </span>
  );
}

/** Loads one data source for a page and renders it, the loading state, or the error. */
function Load<T>({ load, keyName, children }: { load: () => Promise<T>; keyName: string; children: (data: T, reload: () => void) => ReactNode }) {
  const { data, error, reload } = usePolled(load, keyName);
  if (error && !data) return <Failure error={error} />;
  if (!data) return <Loading />;
  return <>{children(data, reload)}</>;
}

function Body({ route, experiments, reloadList }: { route: Route; experiments: Experiment[] | null; reloadList: () => void }) {
  if (route.page === "experiment" && route.id) {
    const id = route.id;
    return (
      <Load key={id} load={() => api.detail(id)} keyName={`exp-${id}`}>
        {(detail, reload) => {
          const changed = () => { reload(); reloadList(); };
          return (
            <>
              <SiteHeader trail={[{ label: "Experiments", to: "#/experiments" }]} page={detail.experiment.name}
                actions={<Controls id={id} status={detail.experiment.status} usersOnNew={detail.arms.cache?.n ?? 0} onDone={changed} />} />
              <ExperimentPage id={id} tab={route.tab} detail={detail} onChanged={changed} />
            </>
          );
        }}
      </Load>
    );
  }
  if (!experiments) return <><SiteHeader page="Loading" /><Loading /></>;
  switch (route.page) {
    case "experiments":
      return <><SiteHeader page="Experiments" actions={<StatusChip experiments={experiments} />} /><ExperimentsPage experiments={experiments} /></>;
    case "activity":
      return (
        <><SiteHeader page="Activity" />
          <Load key="activity" load={() => api.decisions(200)} keyName="activity">{(d) => <ActivityPage decisions={d.decisions} />}</Load></>
      );
    case "connections":
      return (
        <><SiteHeader page="Connections" />
          <Load key="connections" load={() => Promise.all([api.settings(), api.pipeline()])} keyName="connections">
            {([settings, pipeline]) => <ConnectionsPage settings={settings} pipeline={pipeline} experiments={experiments} />}
          </Load></>
      );
    case "setup":
      return (
        <><SiteHeader page="Set up a service" />
          <Load key="setup" load={api.pipeline} keyName="setup">{(p) => <SetupPage pipeline={p} />}</Load></>
      );
    default: {
      const ids = experiments.filter((e) => e.status === "waiting").map((e) => String(e.id));
      return (
        <><SiteHeader page="Inbox" actions={<StatusChip experiments={experiments} />} />
          <Load key={`inbox-${ids.join(",")}`} load={() => Promise.all([api.decisions(200), Promise.all(ids.map(api.detail))])} keyName={`inbox-${ids.join(",")}`}>
            {([feed, waiting], reload) => <OverviewPage experiments={experiments} decisions={feed.decisions} waiting={waiting} onChanged={() => { reload(); reloadList(); }} />}
          </Load></>
      );
    }
  }
}

export default function App() {
  const route = useRoute();
  const [isSearching, setSearching] = useState(false);
  const list = usePolled(api.experiments, "experiments");
  const isUp = list.error ? false : list.data ? true : null;
  const experiments = list.data?.experiments ?? null;

  return (
    <SidebarProvider style={{ "--sidebar-width": "15rem", "--header-height": "3rem" } as CSSProperties}>
      <AppSidebar experiments={experiments} route={route} isUp={isUp} onSearch={() => setSearching(true)} />
      <SidebarInset className="min-w-0">
        {REPLAY && (
          <div className="border-b bg-lilac-soft px-4 py-2 text-center text-[13px] text-lilac-ink">
            Replay of run 8, recorded on 28 Nov 2026 from a real Spanlift and Flagsmith stack. No live controller here, so actions are off.{" "}
            <a href="https://github.com/Malaydewangan09/spanlift#quickstart" className="font-medium underline underline-offset-4">Run it yourself</a>
          </div>
        )}
        <Body route={route} experiments={experiments} reloadList={list.reload} />
      </SidebarInset>
      <CommandMenu open={isSearching} onOpenChange={setSearching} experiments={experiments} />
      <Toaster position="bottom-right" />
    </SidebarProvider>
  );
}
