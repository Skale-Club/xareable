/**
 * SocialPublishDialog — Zernio Social Publishing (Phase P3 Client)
 *
 * Opened from the post viewer (and, in future, the posts grid) to publish a
 * post directly to the user's connected Instagram / Facebook accounts via
 * Zernio. See docs/zernio-social-publishing.md for the full contract.
 */

import { SegmentedControl } from "@/components/ui/choice";
import { FormField } from "@/components/ui/form-field";
import { IconAction } from "@/components/ui/icon-action";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner, LoadingState } from "@/components/ui/spinner";
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { AccountPicker } from "@/components/account-picker";
import { SocialAccountIdentity } from "@/components/social-settings-layout";
import { apiRequest } from "@/lib/queryClient";
import { Instagram, Facebook, Send, ExternalLink, RotateCcw } from "lucide-react";
import type { Post, SocialAccount, SocialStatusResponse, PostPublication } from "@shared/schema";

type PublishablePost = Pick<Post, "id" | "caption" | "content_type" | "slide_count">;

interface SocialPublishDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  post: PublishablePost;
}

type SocialAccountsResponse = {
  configured: boolean;
  mode?: "byok" | "global";
  accounts: SocialAccount[];
};

type PublicationsResponse = { publications: PostPublication[] };

export function SocialPublishDialog({ open, onOpenChange, post }: SocialPublishDialogProps) {
  const { toast } = useToast();
  const { t } = useTranslation();
  const [, setLocation] = useLocation();
  const qc = useQueryClient();

  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [caption, setCaption] = useState(post.caption || "");
  const [timing, setTiming] = useState<"now" | "schedule">("now");
  const [scheduledFor, setScheduledFor] = useState("");
  const [igContentType, setIgContentType] = useState<"feed" | "story">("feed");
  const [igFirstComment, setIgFirstComment] = useState("");
  const [isPublishing, setIsPublishing] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const { data: status, isLoading: statusLoading } = useQuery<SocialStatusResponse>({
    queryKey: ["/api/social/status"],
    enabled: open,
  });

  const { data: accountsResp, isLoading: accountsLoading } = useQuery<SocialAccountsResponse>({
    queryKey: ["/api/social/accounts"],
    enabled: open,
  });

  const { data: publicationsResp } = useQuery<PublicationsResponse>({
    queryKey: ["/api/social/publications", post.id],
    queryFn: () => apiRequest("GET", `/api/social/publications?post_id=${post.id}`).then((r) => r.json()),
    enabled: open && !!post.id,
  });

  // Reset the form whenever the dialog opens (possibly for a different post).
  useEffect(() => {
    if (open) {
      setCaption(post.caption || "");
      setSelectedAccountIds([]);
      setTiming("now");
      setScheduledFor("");
      setIgContentType("feed");
      setIgFirstComment("");
    }
  }, [open, post.id]);

  const configured = status?.configured ?? false;
  const accounts = useMemo(() => (accountsResp?.accounts || []).filter((a) => a.is_active), [accountsResp]);
  const publications = publicationsResp?.publications || [];
  const hasInstagramSelected = selectedAccountIds.some(
    (id) => accounts.find((a) => a.id === id)?.platform === "instagram",
  );

  const hasTiktokSelected = selectedAccountIds.some(
    (id) => accounts.find((a) => a.id === id)?.platform === "tiktok",
  );

  const minDateTimeLocal = useMemo(() => {
    const now = new Date();
    now.setSeconds(0, 0);
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    return now.toISOString().slice(0, 16);
  }, []);

  function toggleAccount(id: string) {
    setSelectedAccountIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function handleGoToSettings() {
    onOpenChange(false);
    setLocation("/settings?tab=social");
  }

  async function handlePublish() {
    if (selectedAccountIds.length === 0 || isPublishing) return;
    if (timing === "schedule" && !scheduledFor) return;

    setIsPublishing(true);
    try {
      // Always send the caption — an explicitly emptied textarea means
      // "publish with no caption" (Zernio allows empty content with media);
      // omitting the field would make the server fall back to post.caption.
      const body: Record<string, unknown> = {
        post_id: post.id,
        account_ids: selectedAccountIds,
        caption: caption.trim(),
      };
      if (timing === "schedule" && scheduledFor) {
        body.scheduled_for = new Date(scheduledFor).toISOString();
      }
      if (hasInstagramSelected) {
        body.instagram_options = {
          content_type: igContentType,
          first_comment: igFirstComment.trim() || undefined,
        };
      }

      await apiRequest("POST", "/api/social/publish", body);
      qc.invalidateQueries({ queryKey: ["/api/social/publications", post.id] });
      toast({
        title: timing === "schedule" ? t("Post scheduled") : t("Post sent for publishing"),
      });
    } catch (error: any) {
      toast({
        title: t("Publish failed"),
        description: String(error?.message || t("Could not publish this post right now.")),
        variant: "destructive",
      });
    } finally {
      setIsPublishing(false);
    }
  }

  async function handleRetry(publicationId: string) {
    if (retryingId) return;
    setRetryingId(publicationId);
    try {
      await apiRequest("POST", `/api/social/publications/${publicationId}/retry`);
      qc.invalidateQueries({ queryKey: ["/api/social/publications", post.id] });
      toast({ title: t("Retrying publish") });
    } catch (error: any) {
      toast({
        title: t("Retry failed"),
        description: String(error?.message || ""),
        variant: "destructive",
      });
    } finally {
      setRetryingId(null);
    }
  }

  const canSubmit =
    configured &&
    selectedAccountIds.length > 0 &&
    !isPublishing &&
    (timing === "now" || !!scheduledFor);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="dialog-social-publish">
        <DialogHeader>
          <DialogTitle>{t("Publish to social media")}</DialogTitle>
          <DialogDescription>
            {t("Send this post directly to your connected social accounts.")}
          </DialogDescription>
        </DialogHeader>

        {statusLoading ? <LoadingState /> : !configured ? (
          <EmptyState compact icon={Send} title={t("Connect a Zernio account to publish directly to Instagram, Facebook and TikTok from Xareable.")}
            action={<Button onClick={handleGoToSettings} data-testid="button-goto-settings-social">{t("Go to Settings")}</Button>} />
        ) : (
          <div className="space-y-5">
            <FormField label={t("Accounts")}>
              {accountsLoading ? <LoadingState className="py-4" label={t("Loading accounts...")} /> : accounts.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("No connected accounts yet.")}{" "}
                  <a href="/settings?tab=social" className="text-foreground underline underline-offset-4" data-testid="button-connect-accounts-link"
                    onClick={(event) => { event.preventDefault(); handleGoToSettings(); }}>
                    {t("Connect one in Settings.")}
                  </a>
                </p>
              ) : (
                <AccountPicker selected={selectedAccountIds} onToggle={toggleAccount} testIdPrefix="checkbox-social-account-"
                  accounts={accounts.map(({ id, platform, username, display_name }) => ({ id, platform, username, name: display_name }))} />
              )}
            </FormField>

            <FormField label={t("Caption")} htmlFor="social-publish-caption"
              hint={post.content_type === "carousel" && t("This post will publish as a multi-image carousel with {n} slides (max 10 per platform).").replace("{n}", String(post.slide_count ?? 1))}>
              <Textarea id="social-publish-caption" value={caption} onChange={(e) => setCaption(e.target.value)}
                className="min-h-28" data-testid="textarea-social-caption" />
            </FormField>

            <FormField label={t("Timing")}>
              <SegmentedControl label={t("Timing")} value={timing} onChange={setTiming} className="flex"
                options={[{ value: "now", label: t("Publish now"), testId: "social-timing-now" }, { value: "schedule", label: t("Schedule"), testId: "social-timing-schedule" }]} />
              {timing === "schedule" && (
                <Input
                  type="datetime-local"
                  aria-label={t("Schedule")}
                  min={minDateTimeLocal}
                  value={scheduledFor}
                  onChange={(e) => setScheduledFor(e.target.value)}
                  data-testid="input-social-scheduled-for"
                />
              )}
            </FormField>

            {hasTiktokSelected && (
              <p className="text-sm text-muted-foreground">
                {t("On TikTok this is published for everyone, with comments, duets and stitches allowed.")}
              </p>
            )}

            {hasInstagramSelected && (
              <div className="space-y-4 rounded-xl border p-4">
                <p className="text-sm font-medium">{t("Instagram options")}</p>
                <FormField label={t("Post as")}>
                  <SegmentedControl label={t("Post as")} value={igContentType} onChange={setIgContentType} className="flex"
                    options={[{ value: "feed", label: t("Feed") }, { value: "story", label: t("Story") }]} />
                </FormField>
                <FormField label={t("First comment (optional)")} htmlFor="social-ig-first-comment"
                  hint={t("Instagram will label this post as AI-generated, as required by Meta.")}>
                  <Textarea id="social-ig-first-comment" value={igFirstComment} onChange={(e) => setIgFirstComment(e.target.value)}
                    placeholder={t("Add a first comment, e.g. hashtags")} className="min-h-16" data-testid="textarea-instagram-first-comment" />
                </FormField>
              </div>
            )}

            {publications.length > 0 && (
              <FormField label={t("Publication history")}>
                <ul className="divide-y divide-card-border">
                  {publications.map((pub) => (
                    <li key={pub.id} className="py-3" data-testid={`row-publication-${pub.id}`}>
                      <div className="flex items-center justify-between gap-3">
                        <SocialAccountIdentity platform={pub.platform} />
                        <div className="flex items-center gap-1">
                          <Badge variant={pub.status === "published" ? "success" : pub.status === "failed" ? "destructive" : "secondary"}
                            data-testid={pub.status === "failed" ? `badge-publication-failed-${pub.id}` : undefined}>
                            {t(pub.status === "published" ? "Published" : pub.status === "failed" ? "Failed" : pub.status === "scheduled" ? "Scheduled" : "Pending")}
                          </Badge>
                          {pub.status === "published" && pub.platform_post_url && (
                            <Button asChild variant="ghost" size="icon" className="h-8 w-8">
                              <a href={pub.platform_post_url} target="_blank" rel="noreferrer" aria-label={t("View post")} data-testid={`link-publication-${pub.id}`}>
                                <ExternalLink aria-hidden="true" />
                              </a>
                            </Button>
                          )}
                          {pub.status === "failed" && (
                            <IconAction icon={RotateCcw} label={t("Retry")} onClick={() => handleRetry(pub.id)} disabled={retryingId !== null}
                              data-testid={`button-retry-publication-${pub.id}`} />
                          )}
                        </div>
                      </div>
                      {pub.status === "failed" && <p className="mt-1 text-xs text-muted-foreground">{pub.error_message || t("Unknown error")}</p>}
                    </li>
                  ))}
                </ul>
              </FormField>
            )}
          </div>
        )}

        {configured && (
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)} data-testid="button-cancel-social-publish">
              {t("Cancel")}
            </Button>
            <Button onClick={handlePublish} disabled={!canSubmit} data-testid="button-submit-social-publish">
              {isPublishing ? <Spinner /> : <Send aria-hidden="true" />}
              {timing === "schedule" ? t("Schedule post") : t("Publish now")}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
