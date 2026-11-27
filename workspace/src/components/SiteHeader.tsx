import { Fragment, type ReactNode } from "react";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { SidebarTrigger } from "@/components/ui/sidebar";

/** Thin sticky top bar: sidebar toggle, breadcrumb, page actions. */
export function SiteHeader({ trail = [], page, actions }: { trail?: { label: string; to: string }[]; page?: string; actions?: ReactNode }) {
  return (
    <header className="sticky top-0 z-20 flex h-(--header-height) shrink-0 items-center gap-2 border-b bg-background/90 px-4 backdrop-blur">
      <SidebarTrigger className="-ml-1 size-7 text-muted-foreground" />
      <Breadcrumb className="min-w-0">
        <BreadcrumbList className="text-[13px]">
          {trail.map((t) => (
            <Fragment key={t.to}>
              <BreadcrumbItem><BreadcrumbLink href={t.to}>{t.label}</BreadcrumbLink></BreadcrumbItem>
              <BreadcrumbSeparator />
            </Fragment>
          ))}
          {page && <BreadcrumbItem className="min-w-0"><BreadcrumbPage className="truncate font-medium">{page}</BreadcrumbPage></BreadcrumbItem>}
        </BreadcrumbList>
      </Breadcrumb>
      <div className="ml-auto flex items-center gap-2">{actions}</div>
    </header>
  );
}
