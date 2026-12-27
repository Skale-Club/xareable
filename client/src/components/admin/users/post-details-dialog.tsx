import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { CollapsibleItem, CollapsibleList } from "@/components/ui/collapsible-list";
import { CopyButton } from "@/components/ui/copy-button";
import { CopyField } from "@/components/ui/copy-field";
import { DetailList } from "@/components/ui/detail-list";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { IconAction } from "@/components/ui/icon-action";
import { MediaThumb } from "@/components/ui/media-thumb";
import { StatCard } from "@/components/ui/stat-card";
import { useTranslation } from "@/hooks/useTranslation";
import { formatCost, formatTokens } from "@/lib/admin";
import type { UserPost } from "@/lib/admin/types";
import { dateLocale } from "@/lib/locale";
import { isVideoUrl } from "@/lib/media";

function TextBlock({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-label">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        {action}
      </div>
      <div className="whitespace-pre-wrap break-words rounded-xl bg-muted/40 p-4 text-sm leading-relaxed">{children}</div>
    </section>
  );
}

/** One post of a user, with its cost and the exact data behind it. Opens over the user's own dialog. */
export function PostDetailsDialog({ posts, openId, onOpen }: { posts: readonly UserPost[]; openId: string | null; onOpen: (id: string | null) => void }) {
  const { t, language } = useTranslation();
  const index = posts.findIndex(post => post.id === openId);
  const post = posts[index];
  if (!post) return null;

  const isVideo = post.content_type === "video" || isVideoUrl(post.image_url);
  const payload = JSON.stringify(post, null, 2);
  const time = (value: string) => new Date(value).toLocaleString(dateLocale(language), { dateStyle: "short", timeStyle: "short" });

  return (
    <Dialog open onOpenChange={open => { if (!open) onOpen(null); }}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <div className="flex items-center justify-between gap-3 pr-9">
            <DialogTitle>{t("Post Details")}</DialogTitle>
            <div className="flex items-center gap-1">
              <IconAction icon={ChevronLeft} label={t("Previous")} disabled={index === 0} onClick={() => onOpen(posts[index - 1].id)} />
              <span className="text-xs tabular-nums text-muted-foreground">{index + 1} {t("of")} {posts.length}</span>
              <IconAction icon={ChevronRight} label={t("Next")} disabled={index === posts.length - 1} onClick={() => onOpen(posts[index + 1].id)} />
            </div>
          </div>
          <DialogDescription>{time(post.created_at)}</DialogDescription>
        </DialogHeader>

        <div className="grid items-start gap-6 md:grid-cols-[15rem_minmax(0,1fr)]">
          <MediaThumb images={isVideo ? [post.thumbnail_url] : [post.image_url, post.thumbnail_url]} videoUrl={isVideo ? post.image_url : null}
            className="h-auto min-h-40 w-full rounded-xl [&>*]:h-auto [&>svg]:size-8" />
          <div className="min-w-0 space-y-field">
            <TextBlock title={t("AI Prompt Used")}>{post.original_prompt || t("No prompt available")}</TextBlock>
            {post.caption && <TextBlock title={t("Generated Caption")} action={<CopyButton size="sm" variant="ghost" value={post.caption} />}>{post.caption}</TextBlock>}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <StatCard label={t("Edits")} value={post.version_count} />
          <StatCard label={t("Tokens")} value={formatTokens(post.total_tokens)} />
          <StatCard label={t("Cost")} value={formatCost(post.total_cost_usd_micros)} sub={`${t("billed")} ${formatCost(post.total_charged_amount_micros)}`} />
        </div>

        <section className="space-y-label">
          <h3 className="section-title">{t("Token and Cost Breakdown")}</h3>
          <DetailList items={[
            { label: t("Text input"), value: `${formatTokens(post.text_input_tokens)} · ${formatCost(post.text_input_cost_usd_micros)}` },
            { label: t("Text output"), value: `${formatTokens(post.text_output_tokens)} · ${formatCost(post.text_output_cost_usd_micros)}` },
            { label: t("Image input"), value: `${formatTokens(post.image_input_tokens)} · ${formatCost(post.image_input_cost_usd_micros)}` },
            { label: t("Image output"), value: `${formatTokens(post.image_output_tokens)} · ${formatCost(post.image_output_cost_usd_micros)}` },
            ...(post.unattributed_cost_usd_micros > 0 ? [{ label: t("Fallback / legacy cost"), value: formatCost(post.unattributed_cost_usd_micros) }] : []),
            { label: t("Text Models"), value: post.text_models.join(", ") || "—" },
            { label: t("Image Models"), value: post.image_models.join(", ") || "—" },
          ]} />
        </section>

        {post.usage_events.length > 0 && (
          <section className="space-y-label">
            <h3 className="section-title">{t("Usage events by post")}</h3>
            <DetailList items={post.usage_events.map(event => ({
              label: <><span className="block text-foreground">{event.event_type || "—"}</span>
                <span className="text-xs">{[event.created_at && time(event.created_at), event.text_model, event.image_model].filter(Boolean).join(" · ")}</span></>,
              value: `${formatTokens(event.total_tokens)} · ${formatCost(event.total_cost_usd_micros)}`,
            }))} />
          </section>
        )}

        <FormField label={t("Post ID")} htmlFor="admin-post-id"><CopyField id="admin-post-id" value={post.id} /></FormField>
        <CollapsibleList>
          <CollapsibleItem value="payload" title={t("Debug payload")} actions={<CopyButton size="sm" variant="ghost" value={payload} label={t("Copy JSON")} />}>
            <pre className="max-h-96 overflow-auto font-mono text-xs leading-relaxed text-muted-foreground">{payload}</pre>
          </CollapsibleItem>
        </CollapsibleList>
      </DialogContent>
    </Dialog>
  );
}
