import type { ReactNode } from "react";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

/** A dropdown with a fixed list of options. Options with the same `group` sit under its name. */
export function OptionSelect<T extends string>({ id, value, onChange, options, label, placeholder, disabled, className, testId }: {
  id?: string;
  value: T | "";
  onChange: (value: T) => void;
  options: readonly { value: T; label: ReactNode; disabled?: boolean; group?: string }[];
  /** Name for screen readers when there is no visible label. */
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  testId?: string;
}) {
  const groups = Array.from(new Set(options.map(option => option.group)));
  return (
    <Select value={value} onValueChange={next => onChange(next as T)} disabled={disabled}>
      <SelectTrigger id={id} aria-label={label} className={cn(className)} data-testid={testId}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {groups.map(group => (
          <SelectGroup key={group ?? ""}>
            {group && <SelectLabel>{group}</SelectLabel>}
            {options.filter(option => option.group === group).map(option => (
              <SelectItem key={option.value} value={option.value} disabled={option.disabled}>{option.label}</SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}
