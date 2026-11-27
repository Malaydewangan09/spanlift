import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { api } from "@/lib/api";
import { usePolled } from "@/lib/usePolled";
import { cn } from "@/lib/utils";
import { ExperimentPage } from "@/pages/ExperimentPage";
import { ExperimentsPage } from "@/pages/ExperimentsPage";

const routeId = () => location.hash.match(/^#\/experiments\/([^/]+)$/)?.[1];

function useRoute() {
  const [id, setId] = useState(routeId);
  useEffect(() => {
    const on = () => setId(routeId());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return id ? decodeURIComponent(id) : undefined;
}

function Brand() {
  return (
    <a href="#/" className="flex items-center gap-2.5 text-[17px] font-bold">
      <svg viewBox="0 0 16 16" className="size-[18px]" aria-hidden>
        <rect x="1" y="3" width="7" height="12" className="fill-old" />
        <rect x="8" y="1" width="7" height="12" className="fill-lilac" />
      </svg>
      Spanlift
    </a>
  );
}

function Shell({ isUp, children }: { isUp: boolean | null; children: React.ReactNode }) {
  return (
    <>
      <header className="sticky top-0 z-10 flex items-center justify-between bg-night px-7 py-3.5 text-white">
        <Brand />
        <span className="flex items-center gap-2 font-mono text-[11px] text-white/60">
          <span className={cn("size-[7px] rounded-full bg-old", isUp === true && "bg-ok", isUp === false && "bg-warn")} />
          {isUp === false ? "Controller unreachable" : isUp ? "Flagsmith · connected" : "Connecting to Flagsmith"}
        </span>
      </header>
      <main className="mx-auto max-w-[1200px] px-7 pb-20 pt-9" aria-live="polite">{children}</main>
    </>
  );
}

function Failure({ error }: { error: Error }) {
  return (
    <Alert className="border-warn/30 bg-warn-soft">
      <AlertDescription className="text-foreground">{error.message} Check that the Spanlift controller is running.</AlertDescription>
    </Alert>
  );
}

function List() {
  const { data, error } = usePolled(api.experiments, "list");
  return (
    <Shell isUp={error ? false : data ? true : null}>
      {data ? <ExperimentsPage experiments={data.experiments} /> : error && <Failure error={error} />}
    </Shell>
  );
}

function Detail({ id }: { id: string }) {
  const { data, error, reload } = usePolled(() => api.detail(id), id);
  return (
    <Shell isUp={error ? false : data ? true : null}>
      {data ? <ExperimentPage id={id} detail={data} onChanged={reload} /> : error && <Failure error={error} />}
    </Shell>
  );
}

export default function App() {
  const id = useRoute();
  return id ? <Detail key={id} id={id} /> : <List />;
}
