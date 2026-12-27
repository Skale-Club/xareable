import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/** A card with a name, for charts, tables and lists. `flush` lets a table touch the edges. */
export function Panel({ title, description, actions, flush = false, children, className, testId }: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  flush?: boolean;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <Card className={cn("min-w-0 overflow-hidden", className)} data-testid={testId}>
      <div className={cn("flex flex-wrap items-center justify-between gap-3 p-5 sm:px-6", !flush && "pb-0 sm:pb-0")}>
        <div className="min-w-0">
          <h2 className="section-title">{title}</h2>
          {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <div className={flush ? "border-t border-card-border" : "p-5 sm:p-6"}>{children}</div>
    </Card>
  );
}
