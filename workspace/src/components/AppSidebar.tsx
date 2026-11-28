import { Activity, BookOpen, FlaskConical, Inbox, Plug, Search, Wrench } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { Kbd } from "@/components/ui/kbd";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader,
  SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarMenuSkeleton,
} from "@/components/ui/sidebar";
import { REPLAY, type Experiment, type Status } from "@/lib/api";
import { href, type Route } from "@/lib/route";
import { cn } from "@/lib/utils";

const DOT: Record<Status, string> = {
  created: "bg-muted-foreground/40",
  running: "bg-lilac-ink",
  paused: "bg-warn",
  waiting: "bg-warn animate-pulse",
  rolled_out: "bg-ok",
  kept_paused: "bg-muted-foreground/40",
  completed: "bg-muted-foreground/40",
};

interface Props extends ComponentProps<typeof Sidebar> {
  experiments: Experiment[] | null;
  route: Route;
  isUp: boolean | null;
  onSearch: () => void;
}

function Item({ to, icon, label, isActive, badge }: { to: string; icon: ReactNode; label: string; isActive: boolean; badge?: ReactNode }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={isActive} className="h-8 text-[13px]">
        <a href={to}>{icon}<span>{label}</span></a>
      </SidebarMenuButton>
      {badge}
    </SidebarMenuItem>
  );
}

export function AppSidebar({ experiments, route, isUp, onSearch, ...props }: Props) {
  const waiting = experiments?.filter((e) => e.status === "waiting").length ?? 0;
  return (
    <Sidebar collapsible="offcanvas" {...props}>
      <SidebarHeader className="gap-3 px-3 pt-3">
        <a href={href.overview} className="flex items-center gap-2 px-1">
          <span className="flex size-6 items-center justify-center rounded-md border bg-background">
            <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden>
              <rect x="1" y="3" width="7" height="12" className="fill-old" />
              <rect x="8" y="1" width="7" height="12" className="fill-lilac-ink" />
            </svg>
          </span>
          <span className="text-[13px] font-semibold tracking-tight">Spanlift</span>
          <span className="ml-auto rounded border px-1.5 py-px font-mono text-[10px] text-muted-foreground">self-hosted</span>
        </a>
        <button type="button" onClick={onSearch} className="flex h-8 items-center gap-2 rounded-md border bg-background px-2.5 text-[13px] text-muted-foreground transition-colors hover:border-foreground/20">
          <Search className="size-3.5" />
          <span>Search</span>
          <Kbd className="ml-auto">⌘K</Kbd>
        </button>
      </SidebarHeader>
      <SidebarContent className="px-1">
        <SidebarGroup>
          <SidebarMenu className="gap-0.5">
            <Item to={href.overview} icon={<Inbox />} label="Inbox" isActive={route.page === "overview"}
              badge={waiting > 0 ? <SidebarMenuBadge className="rounded bg-warn px-1.5 text-[11px] text-white">{waiting}</SidebarMenuBadge> : undefined} />
            <Item to={href.experiments} icon={<FlaskConical />} label="Experiments" isActive={route.page === "experiments"} />
            <Item to={href.activity} icon={<Activity />} label="Activity" isActive={route.page === "activity"} />
          </SidebarMenu>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel className="text-[11px] font-medium uppercase tracking-wider">Experiments</SidebarGroupLabel>
          <SidebarMenu className="gap-0.5">
            {!experiments && Array.from({ length: 2 }, (_, i) => <SidebarMenuItem key={i}><SidebarMenuSkeleton /></SidebarMenuItem>)}
            {experiments?.map((e) => (
              <SidebarMenuItem key={e.id}>
                <SidebarMenuButton asChild isActive={route.page === "experiment" && route.id === String(e.id)} className="h-8 text-[13px]">
                  <a href={href.experiment(e.id)}>
                    <span className="flex size-4 items-center justify-center"><span className={cn("size-1.5 rounded-full", DOT[e.status])} /></span>
                    <span className="truncate">{e.name}</span>
                  </a>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
        <SidebarGroup className="mt-auto">
          <SidebarGroupLabel className="text-[11px] font-medium uppercase tracking-wider">Workspace</SidebarGroupLabel>
          <SidebarMenu className="gap-0.5">
            <Item to={href.connections} icon={<Plug />} label="Connections" isActive={route.page === "connections"} />
            <Item to={href.setup} icon={<Wrench />} label="Set up a service" isActive={route.page === "setup"} />
            <SidebarMenuItem>
              <SidebarMenuButton asChild className="h-8 text-[13px]">
                <a href="https://github.com/Malaydewangan09/spanlift#readme" target="_blank" rel="noreferrer"><BookOpen /><span>Docs</span></a>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="border-t px-4 py-3">
        <a href={href.connections} className="flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground">
          <span className={cn("size-1.5 rounded-full bg-muted-foreground/40", !REPLAY && isUp === true && "bg-ok", isUp === false && "bg-warn")} />
          {REPLAY ? "Replay of run 8, no live controller" : isUp === false ? "Controller unreachable" : isUp ? "Connected to Flagsmith" : "Connecting"}
        </a>
      </SidebarFooter>
    </Sidebar>
  );
}
