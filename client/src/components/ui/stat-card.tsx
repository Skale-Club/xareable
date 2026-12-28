import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export const statGridClass = "grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4";

/** One number with its label. With `onClick` it works as a filter. */
export function StatCard({ label, value, icon: Icon, sub, loading = false, onClick, active = false, testId, className }: {
  label: ReactNode;
  value: ReactNode;
  icon?: LucideIcon;
  sub?: ReactNode;
  loading?: boolean;
  onClick?: () => void;
  active?: boolean;
  testId?: string;
  className?: string;
}) {
  const Frame = onClick ? "button" : "div";
  return (
    <Frame
      {...(onClick ? { type: "button" as const, onClick, "aria-pressed": active } : {})}
      data-testid={testId}
      className={cn(
        "min-w-0 rounded-2xl border border-card-border bg-card p-4 text-left outline-none sm:p-5",
        onClick && "transition-colors hover:border-muted-foreground/60 focus-visible:ring-2 focus-visible:ring-ring",
        active && "border-primary bg-primary/10",
        className,
      )}
    >
      <span className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
        <span className="min-w-0">{label}</span>
        {Icon && <Icon aria-hidden="true" className="size-4 shrink-0" />}
      </span>
      {loading ? <Skeleton className="mt-2 h-8 w-20" />
        : <span className="mt-1.5 block break-words font-display text-2xl font-bold tabular-nums tracking-tight sm:text-3xl">{value}</span>}
      {sub && <span className="mt-1 block text-xs text-muted-foreground">{sub}</span>}
    </Frame>
  );
}
