import { useState } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/hooks/useTranslation";
import type { WorkspacePost } from "@shared/workspace-posts";

export function workspacePostImages(post: WorkspacePost) {
  return post.image_urls ?? (post.image_url ? [post.image_url] : []);
}

export function WorkspacePostMediaPreview({ imageUrls, videoUrl }: { imageUrls: readonly string[]; videoUrl?: string | null }) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const src = imageUrls[index];
  if (videoUrl) {
    return <video src={videoUrl} poster={src} controls playsInline preload="metadata"
      className="max-h-64 w-full rounded-md bg-muted object-contain" />;
  }
  if (!src) return null;

  return (
    <div className="space-y-2">
      <img src={src} alt={imageUrls.length > 1 ? `${t("Slide")} ${index + 1}` : ""}
        referrerPolicy="no-referrer" className="max-h-64 w-full rounded-md bg-muted object-contain" />
      {imageUrls.length > 1 && (
        <div className="flex items-center justify-center gap-3">
          <Button type="button" variant="outline" size="icon" disabled={index === 0}
            aria-label={t("Previous slide")} onClick={() => setIndex(current => current - 1)}>
            <ChevronLeft aria-hidden="true" />
          </Button>
          <span aria-live="polite" className="min-w-24 text-center text-sm text-muted-foreground">
            {t("Slide")} {index + 1} / {imageUrls.length}
          </span>
          <Button type="button" variant="outline" size="icon" disabled={index === imageUrls.length - 1}
            aria-label={t("Next slide")} onClick={() => setIndex(current => current + 1)}>
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      )}
    </div>
  );
}

export function WorkspaceCarouselOrder({ imageUrls, disabled, onMove, onRemove }: {
  imageUrls: readonly string[];
  disabled: boolean;
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
}) {
  const { t } = useTranslation();

  return (
    <ol aria-label={t("Slide order")} className="space-y-2">
      {imageUrls.map((imageUrl, index) => (
        <li key={imageUrl} className="flex items-center gap-2 rounded-md border p-2">
          <img src={imageUrl} alt="" referrerPolicy="no-referrer"
            className="h-12 w-12 shrink-0 rounded bg-muted object-contain" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-medium">{t("Slide")} {index + 1}</p>
            {index === 0 && <p className="text-xs text-muted-foreground">{t("Cover")}</p>}
          </div>
          <Button type="button" variant="ghost" size="icon" disabled={disabled || index === 0}
            aria-label={`${t("Move slide up")} (${index + 1})`} onClick={() => onMove(index, index - 1)}>
            <ArrowUp aria-hidden="true" />
          </Button>
          <Button type="button" variant="ghost" size="icon" disabled={disabled || index === imageUrls.length - 1}
            aria-label={`${t("Move slide down")} (${index + 1})`} onClick={() => onMove(index, index + 1)}>
            <ArrowDown aria-hidden="true" />
          </Button>
          <Button type="button" variant="ghost" size="icon" disabled={disabled}
            aria-label={`${t("Remove slide")} (${index + 1})`} onClick={() => onRemove(index)}>
            <X aria-hidden="true" />
          </Button>
        </li>
      ))}
    </ol>
  );
}
