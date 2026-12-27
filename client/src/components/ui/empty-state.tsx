import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { IconTile } from "@/components/ui/icon-tile";
import { cn } from "@/lib/utils";

export function EmptyState({ icon, title, description, action, compact = false, className, testId }: {
  icon: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  className?: string;
  testId?: string;
}) {
  return (
    <div
      className={cn("flex flex-col items-center rounded-2xl border border-dashed px-6 text-center", compact ? "py-8" : "py-16", className)}
      data-testid={testId}
    >
      <IconTile icon={icon} size={compact ? "sm" : "lg"} />
      <p className={cn("mt-4 font-medium", compact && "text-sm")}>{title}</p>
      {description && <p className="mt-1 max-w-md text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
