import { useState, type DragEvent } from "react";
import { Upload, X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useTranslation } from "@/hooks/useTranslation";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

function accepts(file: File, accept: string) {
  return accept.split(",").map(type => type.trim()).some(type => !type || type === file.type
    || (type.endsWith("/*") && file.type.startsWith(type.slice(0, -1)))
    || (type.startsWith(".") && file.name.toLowerCase().endsWith(type.toLowerCase())));
}

/** Every file upload in the app: click or drop, with the current file shown in place. */
export function MediaDropzone({ id, label, hint, accept, multiple = false, disabled = false, pending = false, pendingLabel,
  previewUrl, previewKind = "image", onFiles, onRemove, icon: Icon = Upload, className, testId, inputTestId }: {
  id?: string;
  label: string;
  hint?: string;
  accept: string;
  multiple?: boolean;
  disabled?: boolean;
  pending?: boolean;
  pendingLabel?: string;
  previewUrl?: string | null;
  previewKind?: "image" | "video";
  onFiles: (files: File[]) => void;
  onRemove?: () => void;
  icon?: LucideIcon;
  className?: string;
  testId?: string;
  inputTestId?: string;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [dragging, setDragging] = useState(false);
  const locked = disabled || pending;

  function drop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    if (locked) return;
    const files = Array.from(event.dataTransfer.files).filter(file => accepts(file, accept));
    if (files.length !== event.dataTransfer.files.length) {
      toast({ title: t("Invalid file type"), description: hint || accept, variant: "destructive" });
    }
    if (files.length) onFiles(multiple ? files : files.slice(0, 1));
  }

  return (
    <div className={cn("group relative h-40", className)} data-testid={testId}>
      <label
        onDrop={drop}
        onDragOver={event => { event.preventDefault(); if (!locked) setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        className={cn(
          "relative flex h-full w-full cursor-pointer flex-col items-center justify-center gap-1 overflow-hidden rounded-xl border bg-muted/40 p-4 text-center transition-colors",
          "focus-within:ring-2 focus-within:ring-ring hover:border-muted-foreground/60",
          !previewUrl && "border-dashed",
          dragging && "border-primary bg-primary/10",
          locked && "cursor-not-allowed opacity-60",
        )}
      >
        <input id={id} type="file" className="sr-only" accept={accept} multiple={multiple} disabled={locked} aria-label={label}
          data-testid={inputTestId}
          onChange={event => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            if (files.length) onFiles(files);
          }} />
        {previewUrl && (previewKind === "video"
          ? <video src={previewUrl} muted playsInline preload="metadata" className="absolute inset-0 h-full w-full object-contain" />
          : <img src={previewUrl} alt="" referrerPolicy="no-referrer" className="absolute inset-0 h-full w-full object-contain" />)}
        <span className={cn(
          "flex flex-col items-center gap-1",
          previewUrl && "absolute inset-0 justify-center bg-black/65 text-white opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100",
          previewUrl && !pending && "[@media(hover:none)]:inset-auto [@media(hover:none)]:bottom-2 [@media(hover:none)]:rounded-lg [@media(hover:none)]:px-2 [@media(hover:none)]:py-1 [@media(hover:none)]:opacity-100 [@media(hover:none)]:[&>svg]:hidden",
          previewUrl && pending && "opacity-100",
        )}>
          {pending ? <Spinner className="mb-1 size-6" /> : <Icon aria-hidden="true" className={cn("mb-1 size-6", !previewUrl && "text-muted-foreground")} />}
          <span className="text-sm font-medium">{pending ? pendingLabel ?? t("Uploading...") : previewUrl ? t("Replace") : label}</span>
          {hint && !previewUrl && !pending && <span className="text-xs text-muted-foreground">{hint}</span>}
        </span>
      </label>
      {previewUrl && onRemove && !locked && (
        <Button type="button" variant="overlay" size="icon" className="absolute right-2 top-2 h-8 w-8" aria-label={t("Remove")} onClick={onRemove}>
          <X aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
