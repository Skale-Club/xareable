import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Scroll area and spacing of every signed-in page. Always the full width of the panel. */
export function Page({ children, className, testId }: { children: ReactNode; className?: string; testId?: string }) {
  return (
    <div className="flex-1 overflow-auto" data-testid={testId}>
      <div className={cn("w-full space-y-6 p-4 sm:p-8 [&>section]:!mt-group", className)}>{children}</div>
    </div>
  );
}

export function PageHeader({ title, description, eyebrow, actions, titleTestId }: {
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
  titleTestId?: string;
}) {
  return (
    <header className="flex min-h-10 flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        {eyebrow && <p className="text-sm text-muted-foreground">{eyebrow}</p>}
        <h1 className="page-title break-words" data-testid={titleTestId}>{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Section({ title, description, actions, children, className, id }: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section className={cn("space-y-5", className)} aria-labelledby={id}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id={id} className="section-title">{title}</h2>
          {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
