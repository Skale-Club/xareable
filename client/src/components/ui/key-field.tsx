import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { useTranslation } from "@/hooks/useTranslation";

/** A saved key or credential: shows a short preview of the current one and takes a new one. */
export function KeyField({ id, label, value, onChange, current, placeholder, hint, badge, secret = true, onClear, clearing = false, testId, clearTestId }: {
  id: string;
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  /** Short preview of the saved value, or nothing when it is not set. */
  current?: string | null;
  placeholder?: string;
  hint?: ReactNode;
  badge?: ReactNode;
  secret?: boolean;
  onClear?: () => void;
  clearing?: boolean;
  testId?: string;
  clearTestId?: string;
}) {
  const { t } = useTranslation();
  return (
    <FormField htmlFor={id} label={badge ? <span className="inline-flex flex-wrap items-center gap-2">{label}{badge}</span> : label}
      hint={<>
        {t("Current")}: {current ? <span className="break-all font-mono text-foreground">{current}</span> : t("Not configured")}
        {hint && <span className="mt-1 block">{hint}</span>}
      </>}>
      <div className="flex gap-2">
        <Input id={id} type={secret ? "password" : "text"} value={value} autoComplete="off" spellCheck={false}
          placeholder={current ? t("Enter a new value to replace it") : placeholder}
          onChange={event => onChange(event.target.value)} data-testid={testId} />
        {current && onClear && (
          <Button type="button" variant="outline" disabled={clearing} onClick={onClear} data-testid={clearTestId}>{t("Remove")}</Button>
        )}
      </div>
    </FormField>
  );
}
