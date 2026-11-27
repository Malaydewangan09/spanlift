import { useEffect, useState } from "react";

export type Page = "overview" | "experiments" | "experiment" | "activity" | "connections" | "setup";
export type Tab = "overview" | "evidence" | "guardrail";
export interface Route { page: Page; id?: string; tab: Tab }

const TABS: Tab[] = ["overview", "evidence", "guardrail"];

export function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[0] === "experiments" && parts[1]) return { page: "experiment", id: parts[1], tab: TABS.includes(parts[2] as Tab) ? (parts[2] as Tab) : "overview" };
  if (parts[0] === "experiments") return { page: "experiments", tab: "overview" };
  if (parts[0] === "activity" || parts[0] === "connections" || parts[0] === "setup") return { page: parts[0], tab: "overview" };
  return { page: "overview", tab: "overview" };
}

export const href = {
  overview: "#/",
  experiments: "#/experiments",
  experiment: (id: string | number, tab: Tab = "overview") => `#/experiments/${encodeURIComponent(String(id))}${tab === "overview" ? "" : `/${tab}`}`,
  activity: "#/activity",
  connections: "#/connections",
  setup: "#/setup",
};

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parse(location.hash));
  useEffect(() => {
    const on = () => { setRoute(parse(location.hash)); scrollTo(0, 0); };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return route;
}
