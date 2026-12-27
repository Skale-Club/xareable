import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const sizes = { sm: "h-9 w-9 [&_svg]:size-4", md: "h-10 w-10 [&_svg]:size-5", lg: "h-14 w-14 [&_svg]:size-6" };

export function IconTile({ icon: Icon, size = "md", active = false, brand = false, className }: {
  icon: LucideIcon;
  size?: keyof typeof sizes;
  active?: boolean;
  /** Colored, for the public pages. */
  brand?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-lg",
        brand ? "bg-brand-soft text-foreground" : active ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground",
        sizes[size],
        className,
      )}
    >
      <Icon />
    </span>
  );
}
