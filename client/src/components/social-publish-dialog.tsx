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
import { useEffect, useMemo, useRef, useState } from "react";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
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
import { SocialAccountIdentity } from "@/components/social-account";
import { apiRequest } from "@/lib/queryClient";
import { Instagram, Facebook, Send, ExternalLink, RotateCcw } from "lucide-react";
import type { Post, SocialAccount, SocialStatusResponse, PostPublication } from "@shared/schema";

type PublishablePost = Pick<Post, "id" | "caption" | "content_type" | "slide_count">;

interface SocialPublishDialogProps {
  versionId?: string | null;
  expectedMedia?: string[];
  onSettings?: () => void;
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

export function SocialPublishDialog({ open, onOpenChange, post, versionId, expectedMedia, onSettings }: SocialPublishDialogProps) {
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
  const sending = useRef(false);
  const [sent, setSent] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const confirmDiscard = useUnsavedChanges(open && !sent && (
    caption !== (post.caption ?? "") || !!igFirstComment || !!scheduledFor || isPublishing
  ));
  function close() {
    if (isPublishing || retryingId || !confirmDiscard()) return false;
    onOpenChange(false);
    return true;
  }

  const { data: status, isLoading: statusLoading, isError: statusFailed, refetch: reloadStatus } = useQuery<SocialStatusResponse>({
    queryKey: ["/api/social/status"],
    staleTime: 0,
    enabled: open,
  });

  const { data: accountsResp, isLoading: accountsLoading, isError: accountsFailed, refetch: reloadAccounts } = useQuery<SocialAccountsResponse>({
    queryKey: ["/api/social/accounts"],
    staleTime: 0,
    enabled: open,
  });

  const { data: publicationsResp, isError: historyFailed, refetch: reloadHistory } = useQuery<PublicationsResponse>({
    queryKey: ["/api/social/publications", post.id],
    queryFn: () => apiRequest("GET", `/api/social/publications?post_id=${post.id}`).then((r) => r.json()),
    enabled: open && !!post.id,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: query => {
      if (!open) return false;
      const rows = query.state.data?.publications ?? [];
      if (rows.some(p => p.status === "pending")) return 15_000;
      const next = Math.min(...rows.filter(p => p.status === "scheduled").map(p => Date.parse(p.scheduled_for ?? "")));
      return Number.isFinite(next) ? Math.max(15_000, Math.min(3_600_000, next - Date.now())) : false;
    },
  });

  // Reset the form whenever the dialog opens (possibly for a different post).
  useEffect(() => {
    if (open) {
      setSent(false);
      setUncertain(false);
      setCaption(post.caption || "");
      setSelectedAccountIds([]);
      setTiming("now");
      setScheduledFor("");
      setIgContentType("feed");
      setIgFirstComment("");
    }
  }, [open, post.id]);

  const configured = status?.configured ?? false;
  const accounts = useMemo(() => (accountsResp?.accounts || []).filter((a) =>
    a.is_active && (!status?.mode || status.mode === a.connection_mode)), [accountsResp, status?.mode]);
  useEffect(() => {
    if (!open || !accountsResp || !status || accountsFailed) return;
    if (selectedAccountIds.some(id => !accounts.some(a => a.id === id))) {
      setSelectedAccountIds(prev => prev.filter(id => accounts.some(a => a.id === id)));
      toast({ title: t("Check your social accounts. A selection is no longer available."), variant: "destructive" });
    }
  }, [accounts, accountsFailed, accountsResp, open, selectedAccountIds, status, toast, t]);
  const publications = publicationsResp?.publications || [];
  const hasInstagramSelected = selectedAccountIds.some(
    (id) => accounts.find((a) => a.id === id)?.platform === "instagram",
  );

  const hasTiktokSelected = selectedAccountIds.some(
    (id) => accounts.find((a) => a.id === id)?.platform === "tiktok",
  );

  function minDateTimeLocal() {
    const now = new Date(Date.now() + 120_000);
    now.setSeconds(0, 0);
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    return now.toISOString().slice(0, 16);
  }

  function toggleAccount(id: string) {
    setSelectedAccountIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function handleGoToSettings() {
    if (!close()) return;
    onSettings?.();
    setLocation("/settings?tab=social");
  }

  async function handlePublish() {
    if (!canSubmit || sending.current) return;
    if (timing === "schedule" && !(Date.parse(scheduledFor) > Date.now() + 60_000)) {
      toast({ title: t("Choose a time more than one minute from now."), variant: "destructive" });
      return;
    }
    if (caption.trim().length > (hasInstagramSelected ? 2200 : 5000) || (hasInstagramSelected && igFirstComment.trim().length > 2200)) {
      toast({ title: t("Shorten the caption or first comment."), variant: "destructive" });
      return;
    }
    sending.current = true;
    setIsPublishing(true);
    try {
      // Always send the caption — an explicitly emptied textarea means
      // "publish with no caption" (Zernio allows empty content with media);
      // omitting the field would make the server fall back to post.caption.
      const body: Record<string, unknown> = {
        post_id: post.id,
        version_id: versionId,
        expected_media: expectedMedia,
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

      const result = await apiRequest("POST", "/api/social/publish", body);
      setSent(true);
      const { publications: rows } = await result.json() as PublicationsResponse;
      const failed = rows.filter(row => row.status === "failed").length;
      qc.invalidateQueries({ queryKey: ["/api/social/publications", post.id] });
      toast({
        title: !rows.length ? t("Check publication history before sending again.")
          : failed === rows.length ? t("Publish failed") : failed ? t("Some accounts failed. Check publication history.")
          : rows.every(row => row.status === "scheduled") ? t("Post scheduled")
          : rows.every(row => row.status === "published") ? t("Published") : t("Post sent for publishing"),
        variant: failed || !rows.length ? "destructive" : "default",
      });
    } catch (error: any) {
      void reloadHistory();
      const unknown = !/^4\d\d:/.test(error?.message ?? "");
      if (unknown) setUncertain(true);
      toast({
        title: unknown ? t("Check publication history before sending again.") : t("Publish failed"),
        description: unknown ? undefined : t(String(error?.message || "Could not publish this post right now.").replace(/^\d+: /, "")),
        variant: "destructive",
      });
    } finally {
      sending.current = false;
      setIsPublishing(false);
    }
  }

  async function handleRetry(publicationId: string) {
    if (sending.current || retryingId || !window.confirm(t("Retry affects all accounts in this publication. Continue?"))) return;
    sending.current = true;
    setRetryingId(publicationId);
    try {
      await apiRequest("POST", `/api/social/publications/${publicationId}/retry`);
      await qc.invalidateQueries({ queryKey: ["/api/social/publications", post.id] });
      toast({ title: t("Retrying publish") });
    } catch (error: any) {
      const unknown = !/^4\d\d:/.test(error?.message ?? "");
      if (unknown) setUncertain(true);
      void reloadHistory();
      toast({
        title: unknown ? t("Check publication history before sending again.") : t("Retry failed"),
        description: unknown ? undefined : t(String(error?.message || "").replace(/^\d+: /, "")),
        variant: "destructive",
      });
    } finally {
      sending.current = false;
      setRetryingId(null);
    }
  }

  const canSubmit =
    configured && !statusFailed && !accountsFailed && !sent && !uncertain && !retryingId &&
    selectedAccountIds.every(id => accounts.some(a => a.id === id)) &&
    selectedAccountIds.length > 0 &&
    !isPublishing &&
    (timing === "now" || !!scheduledFor);

  return (
    <Dialog open={open} onOpenChange={next => { if (!next) close(); }}>
      <DialogContent data-testid="dialog-social-publish">
        <DialogHeader>
          <DialogTitle>{t("Publish to social media")}</DialogTitle>
          <DialogDescription>
            {t("Send this post directly to your connected social accounts.")}
          </DialogDescription>
        </DialogHeader>

        {statusLoading ? <LoadingState /> : statusFailed || accountsFailed ? (
          <EmptyState compact icon={Send} title={t("Could not load social accounts.")}
            action={<Button onClick={() => { void reloadStatus(); void reloadAccounts(); }}>{t("Retry")}</Button>} />
        ) : !configured ? (
          <EmptyState compact icon={Send} title={t("Connect a Zernio account to publish directly to Instagram, Facebook and TikTok from Xareable.")}
            action={<Button onClick={handleGoToSettings} data-testid="button-goto-settings-social">{t("Go to Settings")}</Button>} />
        ) : (
          <div className="space-y-field">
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
                <AccountPicker disabled={isPublishing || sent || uncertain} selected={selectedAccountIds} onToggle={toggleAccount} testIdPrefix="checkbox-social-account-"
                  accounts={accounts.map(({ id, platform, username, display_name }) => ({ id, platform, username, name: display_name }))} />
              )}
            </FormField>

            <FormField label={t("Caption")} htmlFor="social-publish-caption"
              hint={post.content_type === "carousel" && t("This post will publish as a multi-image carousel with {n} slides (max 10 per platform).").replace("{n}", String(post.slide_count ?? 1))}>
              <Textarea id="social-publish-caption" value={caption} readOnly={isPublishing || sent || uncertain} onChange={(e) => setCaption(e.target.value)}
                className="min-h-28" data-testid="textarea-social-caption" />
            </FormField>

            <FormField label={t("Timing")} hint={timing === "schedule" ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined}>
              <SegmentedControl label={t("Timing")} value={timing} disabled={isPublishing || sent || uncertain} onChange={setTiming} className="flex"
                options={[{ value: "now", label: t("Publish now"), testId: "social-timing-now" }, { value: "schedule", label: t("Schedule"), testId: "social-timing-schedule" }]} />
              {timing === "schedule" && (
                <Input
                  type="datetime-local"
                  disabled={isPublishing || sent || uncertain}
                  aria-label={t("Schedule")}
                  min={minDateTimeLocal()}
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
              <div className="space-y-field rounded-xl border p-5">
                <p className="text-sm font-medium">{t("Instagram options")}</p>
                <FormField label={t("Post as")}>
                  <SegmentedControl label={t("Post as")} value={igContentType} disabled={isPublishing || sent || uncertain} onChange={setIgContentType} className="flex"
                    options={[{ value: "feed", label: t("Feed") }, { value: "story", label: t("Story") }]} />
                </FormField>
                <FormField label={t("First comment (optional)")} htmlFor="social-ig-first-comment"
                  hint={t("Instagram will label this post as AI-generated, as required by Meta.")}>
                  <Textarea id="social-ig-first-comment" value={igFirstComment} readOnly={isPublishing || sent || uncertain} onChange={(e) => setIgFirstComment(e.target.value)}
                    placeholder={t("Add a first comment, e.g. hashtags")} className="min-h-16" data-testid="textarea-instagram-first-comment" />
                </FormField>
              </div>
            )}

            {uncertain && <p role="alert" className="text-sm">{t("Check publication history and the social network before sending again.")}</p>}
            {(historyFailed || uncertain) && <Button variant="outline" onClick={() => void reloadHistory()}>{t("Refresh")} · {t("Publication history")}</Button>}
            {publications.length > 0 && (
              <FormField label={t("Publication history")}>
                <ul className="divide-y divide-card-border">
                  {publications.map((pub) => (
                    <li key={pub.id} className="py-3" data-testid={`row-publication-${pub.id}`}>
                      <div className="flex items-center justify-between gap-3">
                        <SocialAccountIdentity platform={pub.platform}
                          username={accountsResp?.accounts.find(a => a.id === pub.social_account_id)?.username}
                          name={accountsResp?.accounts.find(a => a.id === pub.social_account_id)?.display_name} />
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
                          {pub.status === "failed" && pub.zernio_post_id && (
                            <IconAction icon={RotateCcw} label={t("Retry")} onClick={() => handleRetry(pub.id)} disabled={uncertain || historyFailed || isPublishing || retryingId !== null}
                              data-testid={`button-retry-publication-${pub.id}`} />
                          )}
                        </div>
                      </div>
                      {pub.scheduled_for && <p className="mt-1 text-xs text-muted-foreground">{new Date(pub.scheduled_for).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "long" })}</p>}
                      {pub.status === "failed" && <p className="mt-1 break-words text-xs text-muted-foreground">{pub.error_message || t("Unknown error")}</p>}
                    </li>
                  ))}
                </ul>
              </FormField>
            )}
          </div>
        )}

        {configured && (
          <DialogFooter>
            <Button variant="outline" disabled={isPublishing || !!retryingId} onClick={close} data-testid="button-cancel-social-publish">
              {sent ? t("Close") : t("Cancel")}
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
