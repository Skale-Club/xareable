import * as React from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export const SearchField = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, placeholder, ...props }, ref) => (
    <div className={cn("relative w-full sm:w-72", className)}>
      <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input ref={ref} type="search" placeholder={placeholder} aria-label={placeholder} className="rounded-full pl-10" {...props} />
    </div>
  ),
);
SearchField.displayName = "SearchField";
