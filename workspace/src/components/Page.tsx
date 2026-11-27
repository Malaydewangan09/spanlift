import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Page frame: title row with optional actions, then content. Width follows the page's job. */
export function Page({ title, description, actions, wide = false, children }: {
  title: ReactNode; description?: ReactNode; actions?: ReactNode; wide?: boolean; children: ReactNode;
}) {
  return (
    <div className={cn("mx-auto flex w-full flex-col gap-8 px-6 py-8", wide ? "max-w-6xl" : "max-w-4xl")}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {description && <p className="mt-1 text-[13px] text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

/** A titled block inside a page. */
export function Section({ title, aside, children }: { title: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[13px] font-medium">{title}</h2>
        {aside && <div className="text-xs text-muted-foreground">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

/** Bordered surface, no shadow. */
export function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("rounded-md border bg-card", className)}>{children}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-md border border-dashed px-4 py-10 text-center text-[13px] text-muted-foreground">{children}</div>;
}
