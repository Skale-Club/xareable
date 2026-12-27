import type { ReactNode } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

/** A dropdown with a fixed list of options. */
export function OptionSelect<T extends string>({ id, value, onChange, options, label, placeholder, disabled, className, testId }: {
  id?: string;
  value: T | "";
  onChange: (value: T) => void;
  options: readonly { value: T; label: ReactNode; disabled?: boolean }[];
  /** Name for screen readers when there is no visible label. */
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  testId?: string;
}) {
  return (
    <Select value={value} onValueChange={next => onChange(next as T)} disabled={disabled}>
      <SelectTrigger id={id} aria-label={label} className={cn(className)} data-testid={testId}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map(option => (
          <SelectItem key={option.value} value={option.value} disabled={option.disabled}>{option.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
