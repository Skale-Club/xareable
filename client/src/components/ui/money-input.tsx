import * as React from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** An amount in US dollars. */
export const MoneyInput = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(({ className, ...props }, ref) => (
  <div className={cn("relative", className)}>
    <span aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 z-10 -translate-y-1/2 text-sm text-muted-foreground">$</span>
    <Input ref={ref} type="number" min={0} step="0.01" inputMode="decimal" placeholder="0.00" className="pl-7 tabular-nums" {...props} />
  </div>
));
MoneyInput.displayName = "MoneyInput";
