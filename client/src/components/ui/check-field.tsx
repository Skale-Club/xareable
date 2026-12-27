import { useId, type ReactNode } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** Checkbox with its text; the whole row is clickable. */
export function CheckField({ id, label, checked, onChange, disabled, className, testId }: {
  id?: string;
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
  testId?: string;
}) {
  const fallbackId = useId();
  const inputId = id ?? fallbackId;
  return (
    <div className={cn("flex items-center gap-3 rounded-xl border px-4 transition-colors has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/10", className)}>
      <Checkbox id={inputId} checked={checked} disabled={disabled} onCheckedChange={next => onChange(next === true)} data-testid={testId} />
      <Label htmlFor={inputId} className="min-w-0 flex-1 cursor-pointer break-words py-3.5 leading-normal">{label}</Label>
    </div>
  );
}
