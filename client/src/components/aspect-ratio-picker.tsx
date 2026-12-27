import { Choice } from "@/components/ui/choice";
import { cn } from "@/lib/utils";

/** The shape itself, drawn at scale. */
export function AspectRatioShape({ ratio, className }: { ratio: string; className?: string }) {
  const [width, height] = ratio.split(":").map(Number);
  return (
    <span aria-hidden="true" className={cn("flex h-7 w-7 items-center justify-center", className)}>
      <span className="rounded-[3px] border-2 border-current" style={{
        aspectRatio: `${width} / ${height}`, ...(width >= height ? { width: "100%" } : { height: "100%" }),
      }} />
    </span>
  );
}

export function AspectRatioPicker<T extends string>({ value, onChange, options, label, disabled, className, testId }: {
  value: T | null;
  onChange: (value: T) => void;
  options: readonly { value: T; label?: string }[];
  label: string;
  disabled?: boolean;
  className?: string;
  testId?: (value: T) => string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("grid grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))] gap-2", className)}>
      {options.map(option => (
        <Choice key={option.value} selected={option.value === value} disabled={disabled} onClick={() => onChange(option.value)}
          className="flex flex-col items-center gap-2 py-4 text-center" data-testid={testId?.(option.value)}>
          <AspectRatioShape ratio={option.value} className={option.value === value ? "text-primary" : "text-muted-foreground"} />
          <span className="text-xs font-medium">
            {option.label ?? option.value}
            {option.label && <span className="block font-normal text-muted-foreground">{option.value}</span>}
          </span>
        </Choice>
      ))}
    </div>
  );
}
