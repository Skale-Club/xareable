import { Choice } from "@/components/ui/choice";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useTranslation } from "@/hooks/useTranslation";
import type { TextStyle } from "@shared/schema";
import type { ReactNode } from "react";

interface TextStylePickerSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  styles: TextStyle[];
  selectedIds: string[];
  onSelectionChange: (ids: string[]) => void;
  maxSelections?: number;
  title: string;
  trigger: ReactNode;
}

export function TextStylePickerSheet({
  open,
  onOpenChange,
  styles,
  selectedIds,
  onSelectionChange,
  maxSelections = 3,
  title,
  trigger,
}: TextStylePickerSheetProps) {
  const { t } = useTranslation();

  function toggleStyle(styleId: string) {
    if (selectedIds.includes(styleId)) {
      onSelectionChange(selectedIds.filter((id) => id !== styleId));
      return;
    }

    if (selectedIds.length >= maxSelections) {
      onSelectionChange([...selectedIds.slice(1), styleId]);
      return;
    }

    onSelectionChange([...selectedIds, styleId]);
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(22rem,calc(100vw-2rem))] p-3"
      >
        <div className="space-y-3">
          <div>
            <div className="text-sm font-medium">{t(title)}</div>
          </div>
          <div className="grid max-h-64 grid-cols-1 gap-2 overflow-y-auto p-0.5 sm:grid-cols-2">
            {styles.map((style) => (
              <Choice key={style.id} selected={selectedIds.includes(style.id)} onClick={() => toggleStyle(style.id)}
                data-testid={`text-style-sheet-${style.id}`}>
                <span className="block truncate text-base leading-tight" style={{ fontFamily: style.preview.font_family }}>{style.label}</span>
              </Choice>
            ))}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
