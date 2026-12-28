import { Button } from "@/components/ui/button";
import { useTranslation } from "@/hooks/useTranslation";
import { TextStylePickerSheet } from "@/components/text-style-picker-sheet";
import { type TextStyle } from "@shared/schema";
import { Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";

interface TypographySelectorProps {
  availableStyles: TextStyle[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  maxSelections?: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  className?: string;
}

export function TypographySelector({
  availableStyles,
  selectedIds,
  onChange,
  maxSelections = 3,
  open,
  onOpenChange,
  title = "Font styles",
  className,
}: TypographySelectorProps) {
  const { t } = useTranslation();
  const selectedTextStyles = availableStyles.filter((style) =>
    selectedIds.includes(style.id)
  );

  return (
    <div className={cn("space-y-2", className)}>
      <p className="text-sm font-medium">{t(title)}</p>
      <div className="flex flex-wrap items-center gap-2">
        {selectedTextStyles.map((style) => (
          <span key={style.id} className="inline-flex h-10 items-center gap-1 rounded-full border bg-muted/40 pl-4 pr-1 text-sm">
            <span className="font-bold" style={{ fontFamily: style.preview.font_family }}>{style.label}</span>
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label={`${t("Remove")} ${style.label}`}
              onClick={() => onChange(selectedIds.filter((id) => id !== style.id))}>
              <X aria-hidden="true" />
            </Button>
          </span>
        ))}
        <TextStylePickerSheet
          open={open}
          onOpenChange={onOpenChange}
          styles={availableStyles}
          selectedIds={selectedIds}
          onSelectionChange={onChange}
          maxSelections={maxSelections}
          title={t("Choose Typography")}
          trigger={
            <Button type="button" variant="outline" aria-label={t("Add Typography Style")}>
              <Plus aria-hidden="true" />{t("Add")}
            </Button>
          }
        />
      </div>
    </div>
  );
}
