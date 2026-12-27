import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/hooks/useTranslation";

export function Pager({ page, totalPages, onPage, disabled = false, total }: {
  page: number;
  totalPages: number;
  onPage: (page: number) => void;
  disabled?: boolean;
  total?: string;
}) {
  const { t } = useTranslation();
  if (totalPages <= 1 && page === 1) return null;
  return (
    <nav aria-label={t("Pages")} className="flex flex-wrap items-center justify-center gap-3 pt-2">
      <Button variant="outline" size="sm" disabled={disabled || page <= 1} onClick={() => onPage(page - 1)}>
        <ChevronLeft aria-hidden="true" />{t("Previous")}
      </Button>
      <span className="text-sm tabular-nums text-muted-foreground">
        {t("Page")} {page} {t("of")} {Math.max(totalPages, page)}{total && ` · ${total}`}
      </span>
      <Button variant="outline" size="sm" disabled={disabled || page >= totalPages} onClick={() => onPage(page + 1)}>
        {t("Next")}<ChevronRight aria-hidden="true" />
      </Button>
    </nav>
  );
}
