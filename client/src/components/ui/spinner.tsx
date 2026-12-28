import { LoaderCircle, type LucideProps } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { cn } from "@/lib/utils";

export function Spinner({ className, ...props }: LucideProps) {
  return <LoaderCircle aria-hidden="true" className={cn("size-4 shrink-0 animate-spin", className)} {...props} />;
}

/** Loading line for a panel or a section; a whole page uses PageLoader. */
export function LoadingState({ label, className }: { label?: string; className?: string }) {
  const { t } = useTranslation();
  return (
    <p role="status" className={cn("flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground", className)}>
      <Spinner />
      {label ?? t("Loading…")}
    </p>
  );
}
