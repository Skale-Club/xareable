import type { ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { IconAction } from "@/components/ui/icon-action";
import { Input } from "@/components/ui/input";
import { useTranslation } from "@/hooks/useTranslation";

/** Pieces shared by the personal and the company schedules. */

export const trackGridClass = "grid gap-4 md:grid-cols-2 xl:grid-cols-3";

export function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-9 border-t border-card-border pt-9 first:mt-0 first:border-0 first:pt-0">
      <h3 className="section-title mb-6">{title}</h3>
      <div className="space-y-field">{children}</div>
    </section>
  );
}

export function PostingTimesField({ times, onChange, hint }: { times: readonly string[]; onChange: (times: string[]) => void; hint?: string }) {
  const { t } = useTranslation();
  return (
    <FormField label={t("Posting times")} hint={hint}>
      <div className="flex flex-wrap gap-2">
        {times.map((time, index) => (
          <div className="flex items-center" key={index}>
            <Input className="w-32" type="time" required value={time} aria-label={`${t("Posting time")} ${index + 1}`}
              data-testid={`input-track-time-${index}`}
              onChange={event => onChange(times.map((item, position) => position === index ? event.target.value : item))} />
            {times.length > 1 && <IconAction icon={X} label={`${t("Remove")} ${time}`} data-testid={`button-remove-time-${index}`}
              onClick={() => onChange(times.filter((_, position) => position !== index))} />}
          </div>
        ))}
        {times.length < 4 && <Button type="button" variant="outline" data-testid="button-add-time"
          onClick={() => onChange([...times, "12:00"])}><Plus aria-hidden="true" />{t("Add time")}</Button>}
      </div>
    </FormField>
  );
}

export function TrackCard({ name, description, state, schedule, mode, next, problem, actions, testId }: {
  name: string;
  description?: string;
  /** Switch or badge that shows whether the schedule is running. */
  state: ReactNode;
  schedule: ReactNode;
  mode: ReactNode;
  next?: ReactNode;
  problem?: ReactNode;
  actions?: ReactNode;
  testId?: string;
}) {
  return (
    <Card className="flex flex-col gap-4 p-5" data-testid={testId}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="section-title break-words">{name}</h3>
          {description && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{description}</p>}
        </div>
        {state}
      </div>
      <div className="flex-1 space-y-1 text-sm text-muted-foreground">
        <p>{schedule}</p>
        <p>{mode}</p>
        {next && <p className="text-foreground">{next}</p>}
        {problem}
      </div>
      {actions && <div className="flex items-center gap-1 border-t border-card-border pt-3">{actions}</div>}
    </Card>
  );
}
