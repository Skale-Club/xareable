import { Button } from "@/components/ui/button";
import { SaveButton } from "@/components/ui/save-button";
import { useTranslation } from "@/hooks/useTranslation";

/** Saves a long page. Stays in view at the bottom while there is something to save. */
export function SaveBar({ dirty, pending = false, onSave, onDiscard, label, testId }: {
  dirty: boolean;
  pending?: boolean;
  onSave: () => void;
  onDiscard?: () => void;
  label?: string;
  testId?: string;
}) {
  const { t } = useTranslation();
  if (!dirty && !pending) return null;
  return (
    <div role="region" aria-label={t("Unsaved changes")}
      className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-popover-border bg-popover py-3 pl-5 pr-3 shadow-lg animate-in fade-in-0 slide-in-from-bottom-2 motion-reduce:animate-none">
      <p className="text-sm text-muted-foreground">{t("Unsaved changes")}</p>
      <div className="flex items-center gap-2">
        {onDiscard && <Button type="button" variant="ghost" disabled={pending} onClick={onDiscard}>{t("Discard")}</Button>}
        <SaveButton type="button" pending={pending} onClick={onSave} data-testid={testId}>{label ?? t("Save Changes")}</SaveButton>
      </div>
    </div>
  );
}
