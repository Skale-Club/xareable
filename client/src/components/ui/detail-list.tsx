import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Facts about one thing: name on the left, value on the right. */
export function DetailList({ items, className }: { items: readonly { label: ReactNode; value: ReactNode }[]; className?: string }) {
  return (
    <dl className={cn("divide-y divide-card-border text-sm", className)}>
      {items.map((item, index) => (
        <div key={index} className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
          <dt className="text-muted-foreground">{item.label}</dt>
          <dd className="min-w-0 break-words text-right font-medium tabular-nums">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
