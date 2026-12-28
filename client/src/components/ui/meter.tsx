import type { ReactNode } from "react";
import { Progress } from "@/components/ui/progress";

/** A share of a whole: name, value and bar. */
export function Meter({ label, value, percent, hint }: { label: string; value: ReactNode; percent: number; hint?: ReactNode }) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <span>{label}</span>
        <span className="font-medium tabular-nums">{value}</span>
      </div>
      <Progress value={percent} aria-label={label} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
