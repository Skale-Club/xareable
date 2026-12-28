import { LayoutPanelTop, Sparkles, Video } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useTranslation } from "@/hooks/useTranslation";

/** Marks what is not a plain image, on top of a post tile. */
export function PostKindBadge({ type, slideCount, testId }: { type: string | null; slideCount?: number | null; testId?: string }) {
  const { t } = useTranslation();
  if (type === "video") return <Badge variant="overlay" data-testid={testId}><Video aria-hidden="true" />{t("Video")}</Badge>;
  if (type === "enhancement") return <Badge variant="overlay" data-testid={testId}><Sparkles aria-hidden="true" />{t("Enhanced")}</Badge>;
  if (type !== "carousel") return null;
  return (
    <Badge variant="overlay" data-testid={testId}>
      <LayoutPanelTop aria-hidden="true" />
      {slideCount ? t("Carousel · {n}").replace("{n}", String(slideCount)) : t("Carousel")}
    </Badge>
  );
}
