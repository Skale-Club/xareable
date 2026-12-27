import { useState } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const sizes = { sm: "h-8 w-8 rounded-md text-xs", md: "h-10 w-10 rounded-md text-sm", lg: "h-14 w-14 rounded-lg text-lg" };

function initials(name: string) {
  const words = name.replace(/^\+/, "").split(/[\s@._-]+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (name.includes("@") ? "" : words[1]?.[0] ?? "")).toUpperCase();
}

/** Logo of a company or brand, with its initials when there is no logo. `round` is for people. */
export function EntityAvatar({ name, src, icon: Icon, size = "md", round = false, className, testId }: {
  name: string;
  src?: string | null;
  icon?: LucideIcon;
  size?: keyof typeof sizes;
  round?: boolean;
  className?: string;
  testId?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const shape = cn("shrink-0", sizes[size], round && "rounded-full", className);
  if (src && src !== failedSrc) {
    return (
      <img src={src} alt={name} referrerPolicy="no-referrer" onError={() => setFailedSrc(src)}
        className={cn(shape, "bg-muted object-cover")} data-testid={testId} />
    );
  }
  return (
    <span aria-hidden="true" className={cn(shape, "flex items-center justify-center bg-secondary font-semibold text-secondary-foreground")}>
      {Icon ? <Icon className="size-[45%]" /> : initials(name)}
    </span>
  );
}
