import { useId } from "react";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

/** One text of the site or the app, edited in an admin form. */
export function TextSetting({ id, label, hint, value, onChange, placeholder, rows, type, className }: {
  id?: string;
  label: string;
  hint?: string;
  value: string | null | undefined;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Makes it a field with several lines. */
  rows?: number;
  type?: "text" | "url";
  className?: string;
}) {
  const fallbackId = useId();
  const field = { id: id ?? fallbackId, value: value ?? "", placeholder };
  return (
    <FormField label={label} htmlFor={field.id} hint={hint} className={className}>
      {rows
        ? <Textarea {...field} rows={rows} onChange={event => onChange(event.target.value)} />
        : <Input {...field} type={type} onChange={event => onChange(event.target.value)} />}
    </FormField>
  );
}
