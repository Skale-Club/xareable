import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

interface ChoiceProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  selected: boolean;
  /** `card` holds an icon, an image or two lines of text; `pill` holds one short label. */
  shape?: "card" | "pill";
}

/** The one look for "pick an option" across the app. */
export const Choice = React.forwardRef<HTMLButtonElement, ChoiceProps>(
  ({ selected, shape = "card", className, type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      aria-pressed={props.role ? undefined : selected}
      className={cn(
        "relative border outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
        shape === "card" ? "rounded-xl p-3 text-left" : "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full px-3.5 text-sm font-medium",
        selected
          ? "border-primary bg-primary/10 text-foreground"
          : cn("border-border enabled:hover:border-muted-foreground/60 enabled:hover:bg-muted/50", shape === "pill" && "text-muted-foreground"),
        className,
      )}
      {...props}
    />
  ),
);
Choice.displayName = "Choice";

export function SegmentedControl<T extends string | number>({ value, onChange, options, label, disabled, className }: {
  value: T | null;
  onChange: (value: T) => void;
  options: readonly { value: T; label: React.ReactNode; icon?: LucideIcon; testId?: string }[];
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("inline-flex max-w-full gap-0.5 overflow-x-auto rounded-full bg-muted p-1", className)}>
      {options.map(({ value: option, label: text, icon: Icon, testId }) => (
        <button
          key={option}
          type="button"
          disabled={disabled}
          aria-pressed={option === value}
          onClick={() => onChange(option)}
          data-testid={testId}
          className={cn(
            "inline-flex min-h-8 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50",
            option === value ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {Icon && <Icon aria-hidden="true" className="size-4" />}
          {text}
        </button>
      ))}
    </div>
  );
}
