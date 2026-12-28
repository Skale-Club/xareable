import type { FormEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** One panel per settings screen; each section names the setting on the left and holds its controls on the right. */
export function SettingsPanel({ children, className, testId }: { children: ReactNode; className?: string; testId?: string }) {
  return (
    <div data-testid={testId}
      className={cn("w-full divide-y divide-card-border overflow-hidden rounded-2xl border border-card-border bg-card text-card-foreground", className)}>
      {children}
    </div>
  );
}

export function SettingsSection({ id, title, description, badge, onSubmit, children, className, testId }: {
  id?: string;
  title: ReactNode;
  description?: ReactNode;
  badge?: ReactNode;
  /** Makes the controls a form. */
  onSubmit?: () => void;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  const Controls = onSubmit ? "form" : "div";
  return (
    <section aria-labelledby={id} data-testid={testId} className="grid min-w-0 gap-6 px-5 py-7 sm:p-8 lg:grid-cols-[minmax(0,17rem)_minmax(0,1fr)] lg:gap-10">
      <div className="min-w-0 space-y-1.5">
        <h2 id={id} className="section-title">{title}</h2>
        {description && <p className="max-w-prose text-sm text-muted-foreground">{description}</p>}
        {badge && <div className="pt-1">{badge}</div>}
      </div>
      <Controls className={cn("min-w-0 space-y-field", className)}
        {...(onSubmit ? { onSubmit: (event: FormEvent) => { event.preventDefault(); onSubmit(); } } : {})}>
        {children}
      </Controls>
    </section>
  );
}

/** Row of buttons that closes a settings section. */
export function SettingsActions({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {children}
      {note && <p role="status" className="ml-1 text-sm text-muted-foreground">{note}</p>}
    </div>
  );
}
