import { BookOpen, LayoutDashboard } from "lucide-react";
import type { ComponentProps } from "react";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader,
  SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarMenuSkeleton,
} from "@/components/ui/sidebar";
import type { Experiment, Status } from "@/lib/api";
import { STATUS_LABEL } from "@/lib/format";
import { cn } from "@/lib/utils";

const DOT: Record<Status, string> = {
  created: "bg-muted-foreground/50",
  running: "bg-lilac",
  paused: "bg-warn",
  waiting: "bg-warn animate-pulse",
  rolled_out: "bg-ok",
  kept_paused: "bg-muted-foreground/50",
  completed: "bg-muted-foreground/50",
};

interface Props extends ComponentProps<typeof Sidebar> {
  experiments: Experiment[] | null;
  activeId?: string;
  isUp: boolean | null;
}

export function AppSidebar({ experiments, activeId, isUp, ...props }: Props) {
  const waiting = experiments?.filter((e) => e.status === "waiting").length ?? 0;
  return (
    <Sidebar collapsible="offcanvas" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild className="data-[slot=sidebar-menu-button]:!p-1.5">
              <a href="#/">
                <svg viewBox="0 0 16 16" className="!size-5" aria-hidden>
                  <rect x="1" y="3" width="7" height="12" className="fill-old" />
                  <rect x="8" y="1" width="7" height="12" className="fill-lilac" />
                </svg>
                <span className="text-base font-semibold">Spanlift</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton asChild isActive={!activeId} tooltip="Overview">
                <a href="#/"><LayoutDashboard />Overview</a>
              </SidebarMenuButton>
              {waiting > 0 && <SidebarMenuBadge className="text-warn">{waiting}</SidebarMenuBadge>}
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>Experiments</SidebarGroupLabel>
          <SidebarMenu>
            {!experiments && Array.from({ length: 2 }, (_, i) => <SidebarMenuItem key={i}><SidebarMenuSkeleton showIcon /></SidebarMenuItem>)}
            {experiments?.map((e) => (
              <SidebarMenuItem key={e.id}>
                <SidebarMenuButton asChild isActive={activeId === String(e.id)} tooltip={`${e.name}, ${STATUS_LABEL[e.status]}`}>
                  <a href={`#/experiments/${e.id}`}>
                    <span className="flex size-4 items-center justify-center"><span className={cn("size-2 rounded-full", DOT[e.status])} /></span>
                    <span className="truncate">{e.name}</span>
                  </a>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild size="sm" className="text-muted-foreground">
              <a href="https://github.com/Malaydewangan09/spanlift#readme" target="_blank" rel="noreferrer"><BookOpen />How Spanlift works</a>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <div className="flex items-center gap-2 px-2 pb-1 text-xs text-muted-foreground">
          <span className={cn("size-1.5 rounded-full bg-muted-foreground/50", isUp === true && "bg-ok", isUp === false && "bg-warn")} />
          {isUp === false ? "Controller unreachable" : isUp ? "Connected to Flagsmith" : "Connecting"}
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
