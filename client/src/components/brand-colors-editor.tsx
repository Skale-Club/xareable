import { Plus, X } from "lucide-react";
import { ColorPicker } from "@/components/ui/color-picker";
import { IconAction } from "@/components/ui/icon-action";
import { useTranslation } from "@/hooks/useTranslation";

/** Up to four brand colors, used in the setup, in Settings and in the company settings. */
export function BrandColorsEditor({ colors, onChange, min = 2, max = 4, labels, disabled = false }: {
  colors: readonly string[];
  onChange: (colors: string[]) => void;
  min?: number;
  max?: number;
  /** Names for a fixed set of colors. */
  labels?: readonly string[];
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const name = (index: number) => labels?.[index] ?? (index === 0 ? t("Primary") : index === 1 ? t("Secondary") : `${t("Color")} ${index + 1}`);
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {colors.map((color, index) => (
        <div key={index} className="overflow-hidden rounded-xl border">
          <ColorPicker value={color} label={name(index)} disabled={disabled} className="h-20 w-full" testId={`color-picker-${index}`}
            onChange={next => onChange(colors.map((current, position) => position === index ? next : current))} />
          <div className="flex min-h-14 items-center justify-between gap-1 py-2 pl-3 pr-1.5">
            <p className="min-w-0 text-sm font-medium leading-tight">
              {name(index)}
              <span className="block font-mono text-xs font-normal uppercase text-muted-foreground">{color}</span>
            </p>
            {!disabled && colors.length > min && (
              <IconAction icon={X} label={`${t("Remove color")} ${index + 1}`} data-testid={`remove-color-${index}`}
                onClick={() => onChange(colors.filter((_, position) => position !== index))} />
            )}
          </div>
        </div>
      ))}
      {!disabled && colors.length < max && (
        <button type="button" onClick={() => onChange([...colors, "#9CA3AF"])} data-testid="add-color-button"
          className="flex min-h-32 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed text-sm text-muted-foreground outline-none transition-colors hover:border-muted-foreground/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <Plus aria-hidden="true" className="size-5" />{t("Add color")}
        </button>
      )}
    </div>
  );
}
