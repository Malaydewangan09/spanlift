import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { AppSidebar } from "@/components/AppSidebar";
import { Controls } from "@/components/Controls";
import { SiteHeader } from "@/components/SiteHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { Toaster } from "@/components/ui/sonner";
import { api, type Experiment } from "@/lib/api";
import { usePolled } from "@/lib/usePolled";
import { ExperimentPage } from "@/pages/ExperimentPage";
import { OverviewPage } from "@/pages/OverviewPage";

const routeId = () => location.hash.match(/^#\/experiments\/([^/]+)$/)?.[1];

function useRoute() {
  const [id, setId] = useState(routeId);
  useEffect(() => {
    const on = () => { setId(routeId()); scrollTo(0, 0); };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return id ? decodeURIComponent(id) : undefined;
}

function Body({ children }: { children: ReactNode }) {
  return <div className="@container/main flex flex-1 flex-col gap-4 px-4 py-4 md:gap-6 md:py-6 lg:px-6">{children}</div>;
}

function Failure({ error }: { error: Error }) {
  return (
    <Alert variant="destructive">
      <AlertDescription>{error.message} Check that the Spanlift controller is running.</AlertDescription>
    </Alert>
  );
}

function Loading() {
  return (
    <>
      <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @5xl/main:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-32 rounded-xl" />)}
      </div>
      <Skeleton className="h-80 rounded-xl" />
    </>
  );
}

function Overview({ experiments }: { experiments: Experiment[] | null }) {
  const feed = usePolled(() => api.decisions(200), "decisions");
  const waitingId = experiments?.find((e) => e.status === "waiting")?.id;
  const waiting = usePolled(() => (waitingId == null ? Promise.resolve(null) : api.detail(String(waitingId))), `waiting-${waitingId}`);
  return (
    <>
      <SiteHeader />
      <Body>
        {feed.error ? <Failure error={feed.error} /> : experiments && feed.data
          ? <OverviewPage experiments={experiments} decisions={feed.data.decisions} waiting={waiting.data} />
          : <Loading />}
      </Body>
    </>
  );
}

function ExperimentView({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { data, error, reload } = usePolled(() => api.detail(id), id);
  const changed = () => { reload(); onChanged(); };
  return (
    <>
      <SiteHeader
        page={data?.experiment.name}
        actions={data && <Controls id={id} status={data.experiment.status} usersOnNew={data.arms.cache?.n ?? 0} onDone={changed} />}
      />
      <Body>{error ? <Failure error={error} /> : data ? <ExperimentPage id={id} detail={data} onChanged={changed} /> : <Loading />}</Body>
    </>
  );
}

export default function App() {
  const id = useRoute();
  const list = usePolled(api.experiments, "experiments");
  const isUp = list.error ? false : list.data ? true : null;

  return (
    <SidebarProvider style={{ "--sidebar-width": "calc(var(--spacing) * 64)", "--header-height": "calc(var(--spacing) * 12)" } as CSSProperties}>
      <AppSidebar variant="inset" experiments={list.data?.experiments ?? null} activeId={id} isUp={isUp} />
      <SidebarInset>
        {id ? <ExperimentView key={id} id={id} onChanged={list.reload} /> : <Overview experiments={list.data?.experiments ?? null} />}
      </SidebarInset>
      <Toaster position="bottom-right" />
    </SidebarProvider>
  );
}
