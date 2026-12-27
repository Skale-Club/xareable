import { forwardRef, type ComponentPropsWithoutRef, type ElementType } from "react";
import { AspectRatioShape } from "@/components/aspect-ratio-picker";
import { Choice } from "@/components/ui/choice";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { VoiceInputButton } from "@/components/voice-input-button";
import { useTranslation } from "@/hooks/useTranslation";
import { cn } from "@/lib/utils";
import { LOGO_POSITIONS } from "@shared/schema";

/** Pieces shared by the windows that create and edit a post. */

export function StepHeader({ title, description, step, total }: { title: string; description: string; step: number; total: number }) {
  const { t } = useTranslation();
  return (
    <DialogHeader>
      <div className="flex items-center justify-between gap-3 pr-9">
        <DialogTitle>{title}</DialogTitle>
        <span className="text-xs tabular-nums text-muted-foreground">{t("Step")} {step + 1} {t("of")} {total}</span>
      </div>
      <DialogDescription className="sr-only">{description}</DialogDescription>
      <Progress value={((step + 1) / total) * 100} className="!mt-4 h-1" />
    </DialogHeader>
  );
}

export function StepIntro({ title, description }: { title: string; description?: string }) {
  return (
    <div className="space-y-1">
      <p className="font-medium">{title}</p>
      {description && <p className="text-sm text-muted-foreground">{description}</p>}
    </div>
  );
}

/** An option with an icon above its name. */
export const IconChoice = forwardRef<HTMLButtonElement, {
  icon: ElementType;
  label: string;
  description?: string;
} & ComponentPropsWithoutRef<typeof Choice>>(function IconChoice({ icon: Icon, label, description, className, ...props }, ref) {
  return (
    <Choice ref={ref} className={cn("flex flex-col items-center justify-center gap-1 p-3 text-center", className)} {...props}>
      <Icon aria-hidden="true" className={cn("mb-1 size-6", props.selected ? "text-primary" : "text-muted-foreground")} />
      <span className="text-sm font-medium leading-tight">{label}</span>
      {description && <span className="text-xs leading-tight text-muted-foreground">{description}</span>}
    </Choice>
  );
});

/** An option made of a name and one line of text. */
export function TextChoice({ label, description, className, ...props }: { label: string; description?: string } & ComponentPropsWithoutRef<typeof Choice>) {
  return (
    <Choice className={cn("p-4", className)} {...props}>
      <span className="block text-sm font-medium">{label}</span>
      {description && <span className="mt-1 block text-xs text-muted-foreground">{description}</span>}
    </Choice>
  );
}

export function FormatPicker({ formats, value, onChange, testId }: {
  formats: readonly { id?: string; value: string; label: string; subtitle?: string }[];
  value: string;
  onChange: (value: string) => void;
  testId: (value: string) => string;
}) {
  const { t } = useTranslation();
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="group" aria-label={t("Aspect ratio")}>
      {formats.map(format => (
        <Choice key={format.id || format.value} selected={value === format.value} onClick={() => onChange(format.value)}
          className="flex items-center gap-3 p-4" data-testid={testId(format.value)}>
          <AspectRatioShape ratio={format.value} className={cn("shrink-0", value === format.value ? "text-primary" : "text-muted-foreground")} />
          <span className="min-w-0">
            <span className="block text-sm font-medium leading-tight">{t(format.label)}</span>
            {format.subtitle && <span className="block text-xs text-muted-foreground">{t(format.subtitle)}</span>}
            <span className="block text-xs tabular-nums text-muted-foreground">{format.value}</span>
          </span>
        </Choice>
      ))}
    </div>
  );
}

const logoPositionLabels: Record<string, string> = {
  "top-left": "Top Left", "top-center": "Top Center", "top-right": "Top Right",
  "middle-left": "Middle Left", "middle-center": "Center", "middle-right": "Middle Right",
  "bottom-left": "Bottom Left", "bottom-center": "Bottom Center", "bottom-right": "Bottom Right",
};

/** Whether the logo goes on the picture and, on a small copy of the picture, where. */
export function LogoPicker({ useLogo, onUseLogo, position, onPosition, ratio, testIdPrefix }: {
  useLogo: boolean;
  onUseLogo: (value: boolean) => void;
  position: string;
  onPosition: (value: string) => void;
  ratio: string;
  testIdPrefix: string;
}) {
  const { t } = useTranslation();
  const [width, height] = ratio.split(":").map(Number);
  return (
    <div className="space-y-field">
      <div className="grid gap-2 sm:grid-cols-2">
        <TextChoice selected={useLogo} onClick={() => onUseLogo(true)} label={t("Include Logo")} description={t("Add brand logo to post")} />
        <TextChoice selected={!useLogo} onClick={() => onUseLogo(false)} label={t("No Logo")} description={t("Skip logo placement")} />
      </div>
      {useLogo && (
        <div className="flex flex-col items-center gap-3">
          <p className="text-sm text-muted-foreground">{t("Select logo position")}</p>
          <div role="group" aria-label={t("Select logo position")} style={{ aspectRatio: `${width || 1} / ${height || 1}` }}
            className="grid max-h-56 min-h-32 max-w-full grid-cols-3 grid-rows-3 gap-1.5 rounded-xl border bg-muted/40 p-2">
            {LOGO_POSITIONS.map(value => (
              <button key={value} type="button" title={t(logoPositionLabels[value])} aria-label={t(logoPositionLabels[value])}
                aria-pressed={position === value} onClick={() => onPosition(value)} data-testid={testIdPrefix + value}
                className={cn(
                  "min-w-12 rounded-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                  position === value ? "bg-primary" : "bg-muted hover:bg-muted-foreground/40",
                )} />
            ))}
          </div>
          <p aria-live="polite" className="text-sm font-medium">{t(logoPositionLabels[position] ?? position)}</p>
        </div>
      )}
    </div>
  );
}

/** A text box that also takes dictation. */
export function VoiceTextField({ id, label, hint, value, onChange, className, ...props }: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  onChange: (update: string | ((previous: string) => string)) => void;
} & Omit<ComponentPropsWithoutRef<typeof Textarea>, "id" | "value" | "onChange">) {
  return (
    <div className="space-y-label">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        <VoiceInputButton onTranscription={text => onChange(previous => (previous ? `${previous} ${text}` : text))} />
      </div>
      <Textarea id={id} value={value} onChange={event => onChange(event.target.value)} className={cn("min-h-28", className)} {...props} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
