/**
 * Autopilot — Auto-Post Scheduling System (client)
 *
 * `/autopilot`: manage "tracks" (trilhas) of automatic post creation, review
 * the manual-approval queue, and browse recent generation/publish history.
 * See docs/autopost-scheduling.md for the full state machine and cron design
 * this page is a client for (server/routes/autopost.routes.ts).
 *
 * Timezone note (supabase/migrations/20260821000001_auto_post_tracks_timezone.sql):
 * `posting_times` / `weekly_day` are now LOCAL wall-clock values in the
 * track's own `timezone` column (an IANA identifier, e.g.
 * "America/New_York") — see shared/schema.ts's "Auto-Post Scheduling"
 * region. The form sends the user's wall-clock times and weekday AS-IS, with
 * `timezone` supplied by `detectBrowserTimeZone()` below; there is no
 * client-side local<->UTC conversion anymore — the server
 * (`computeNextSlotAt`, server/services/autopost.service.ts) does all the
 * timezone-aware scheduling math, including DST. This replaces the old
 * design (deleted: `utcTimeToLocal` / `localTimeToUtc` / `dayShiftBetween` /
 * `shiftWeekday`), which converted local -> UTC exactly once at save time
 * using that day's offset — correct until the next DST transition, then
 * silently an hour off. Everywhere else on this page (next_slot_at,
 * scheduled_for, published_at, ...) is a full timestamptz that the browser's
 * Date/Intl already renders in local time with no conversion needed; that
 * part was never affected by the bug.
 */

import { AspectRatioPicker } from "@/components/aspect-ratio-picker";
import { AccountPicker } from "@/components/account-picker";
import { SegmentedControl } from "@/components/ui/choice";
import { FormField, SettingRow } from "@/components/ui/form-field";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { IconAction } from "@/components/ui/icon-action";
import { PostTile, postGridClass } from "@/components/ui/post-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { Page, PageHeader, Section } from "@/components/ui/page";
import { OptionSelect } from "@/components/ui/option-select";
import { Spinner, LoadingState } from "@/components/ui/spinner";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { useAuth } from "@/lib/auth";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Alert } from "@/components/ui/alert";
import { ContentLanguageSelect } from "@/components/ui/ContentLanguageSelect";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Bot, ExternalLink, History, ListChecks, Plus, RotateCcw, Share2, Trash2 } from "lucide-react";
import { FormSection, PostingTimesField, TrackCard, trackGridClass } from "@/components/autopilot-parts";
import { TextChoice } from "@/components/post-form-parts";
import { DEFAULT_STYLE_CATALOG } from "@shared/schema";
import type {
  AutoPostTrack,
  AutoPostItem,
  AutoPostTrackCadence,
  AutoPostApprovalMode,
  AutoPostItemStatus,
  SocialAccount,
  SupportedLanguage,
  StyleCatalog,
} from "@shared/schema";

// ── Timezone helper (pure) ───────────────────────────────────────────────────
// posting_times / weekly_day are now LOCAL wall-clock values in the track's
// own `timezone` column — no client-side conversion needed. This is the only
// timezone-related helper left on this page.

/** Best-effort detection of the browser's IANA timezone. Falls back to
 * "UTC" if the runtime doesn't expose it (very old browsers / unusual
 * embedding contexts) — matches the server-side column default (see
 * supabase/migrations/20260821000001_auto_post_tracks_timezone.sql), so a
 * fallback here and a fallback there mean the same thing. */
function detectBrowserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

const WEEKDAY_KEYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const ASPECT_RATIO_OPTIONS = ["1:1", "4:5", "3:4", "9:16", "16:9", "4:3"] as const;
/** Radix Select disallows an empty-string item value, so "no override" (the
 * `postMood: ""` form-state / omitted generation_params.post_mood convention)
 * needs a non-empty sentinel in the UI layer only. */
const DEFAULT_POST_MOOD_VALUE = "__default__";

/**
 * Renders a track's cadence plainly — `posting_times`/`weekly_day` are
 * already the track's own local wall-clock values, no conversion needed.
 * When the track's `timezone` differs from the browser's CURRENT zone (the
 * owner traveled, or is viewing a track created while somewhere else), the
 * zone is appended explicitly — otherwise "Daily at 09:00" would silently
 * read as "in your timezone right now," which may not be true.
 */
function formatCadenceSummary(track: AutoPostTrack, t: (s: string) => string): string {
  const timesStr = [...track.posting_times].sort().join(", ");
  const browserTimeZone = detectBrowserTimeZone();
  const tzSuffix = track.timezone && track.timezone !== browserTimeZone ? ` (${track.timezone})` : "";

  if (track.cadence === "daily") {
    return t("Daily at {times}").replace("{times}", timesStr) + tzSuffix;
  }
  const dayLabel =
    track.weekly_day !== null && track.weekly_day !== undefined ? t(WEEKDAY_KEYS[track.weekly_day]) : "?";
  return t("Weekly on {day} at {times}").replace("{day}", dayLabel).replace("{times}", timesStr) + tzSuffix;
}

function getStatusMeta(
  status: AutoPostItemStatus,
  t: (s: string) => string,
): { label: string; variant: BadgeProps["variant"]; spinning: boolean } {
  switch (status) {
    case "queued":
      return { label: t("Queued"), variant: "secondary", spinning: false };
    case "generating":
      return { label: t("Generating"), variant: "secondary", spinning: true };
    case "awaiting_approval":
      return { label: t("Awaiting Approval"), variant: "warning", spinning: false };
    case "approved":
      return { label: t("Approved"), variant: "default", spinning: false };
    case "publishing":
      return { label: t("Publishing"), variant: "secondary", spinning: true };
    case "published":
      return { label: t("Published"), variant: "success", spinning: false };
    case "rejected":
      return { label: t("Rejected"), variant: "secondary", spinning: false };
    case "failed":
      return { label: t("Failed"), variant: "destructive", spinning: false };
  }
}

// ── Types ─────────────────────────────────────────────────────────────────────

type AutoPostItemRow = AutoPostItem & {
  post: { image_url: string | null; thumbnail_url: string | null; caption: string | null } | null;
  track: { name: string } | null;
};

type SocialAccountsResponse = { configured: boolean; mode?: "byok" | "global"; accounts: SocialAccount[] };

interface TrackPayload {
  name: string;
  system_prompt: string;
  cadence: AutoPostTrackCadence;
  posting_times: string[];
  weekly_day?: number;
  timezone: string;
  approval_mode: AutoPostApprovalMode;
  account_ids: string[];
  generation_params: {
    aspect_ratio?: string;
    content_language?: SupportedLanguage;
    use_text?: boolean;
    use_logo?: boolean;
    post_mood?: string;
  };
  is_active: boolean;
}

interface TrackFormState {
  name: string;
  systemPrompt: string;
  cadence: AutoPostTrackCadence;
  times: string[];
  weekday: number;
  /** The IANA zone `times`/`weekday` are wall-clock values IN — detected
   * from the browser for a new track, or carried over from `track.timezone`
   * unchanged when editing an existing one (so editing a track someone
   * created while traveling doesn't silently re-zone it to wherever the
   * editor happens to be right now). */
  timezone: string;
  approvalMode: AutoPostApprovalMode;
  accountIds: string[];
  isActive: boolean;
  aspectRatio: string;
  contentLanguage: SupportedLanguage;
  postMood: string;
  useText: boolean;
  useLogo: boolean;
}

function buildInitialFormState(track: AutoPostTrack | null): TrackFormState {
  if (!track) {
    return {
      name: "",
      systemPrompt: "",
      cadence: "daily",
      times: ["09:00"],
      weekday: new Date().getDay(),
      timezone: detectBrowserTimeZone(),
      approvalMode: "manual",
      accountIds: [],
      isActive: true,
      aspectRatio: "1:1",
      contentLanguage: "en",
      postMood: "",
      useText: true,
      useLogo: false,
    };
  }

  const gp = track.generation_params || {};

  return {
    name: track.name,
    systemPrompt: track.system_prompt,
    cadence: track.cadence,
    times: track.posting_times.length > 0 ? [...track.posting_times] : ["09:00"],
    weekday: track.weekly_day !== null && track.weekly_day !== undefined ? track.weekly_day : new Date().getDay(),
    // Existing tracks always carry a `timezone` (column default 'UTC'), but
    // fall back defensively rather than trust that unconditionally.
    timezone: track.timezone || detectBrowserTimeZone(),
    approvalMode: track.approval_mode,
    accountIds: track.account_ids,
    isActive: track.is_active,
    aspectRatio: gp.aspect_ratio ?? "1:1",
    contentLanguage: gp.content_language ?? "en",
    postMood: gp.post_mood ?? "",
    useText: gp.use_text ?? true,
    useLogo: gp.use_logo ?? false,
  };
}


interface TrackFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  track: AutoPostTrack | null;
  accounts: SocialAccount[];
  accountsConfigured: boolean;
  accountsLoading: boolean;
  submitting: boolean;
  onSubmit: (payload: TrackPayload) => void;
}

function TrackFormDialog({
  open,
  onOpenChange,
  track,
  accounts,
  accountsConfigured,
  accountsLoading,
  submitting,
  onSubmit,
}: TrackFormDialogProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const [form, setForm] = useState<TrackFormState>(() => buildInitialFormState(track));

  // m6 — same source post-creator-dialog.tsx reads post moods from, so the
  // ids offered here always match what the server (and generateAutoPost)
  // actually recognize.
  const { data: styleCatalog } = useQuery<StyleCatalog>({
    queryKey: ["/api/style-catalog"],
    enabled: open,
  });
  const catalog = styleCatalog || DEFAULT_STYLE_CATALOG;
  const postMoods = catalog.post_moods?.length ? catalog.post_moods : DEFAULT_STYLE_CATALOG.post_moods;

  useEffect(() => {
    if (open) setForm(buildInitialFormState(track));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, track?.id]);

  function handleGoToSocialSettings() {
    onOpenChange(false);
    setLocation("/settings?tab=social");
  }

  function handleSubmit() {
    if (!form.name.trim()) {
      toast({ title: t("Name is required."), variant: "destructive" });
      return;
    }
    if (!form.systemPrompt.trim()) {
      toast({ title: t("System prompt is required."), variant: "destructive" });
      return;
    }
    if (form.times.length === 0) {
      toast({ title: t("At least one posting time is required."), variant: "destructive" });
      return;
    }
    // m3 — belt-and-suspenders with the server's own EFFECTIVE-config check:
    // an 'auto' track with no target accounts would generate (and charge
    // for) a post every slot forever with nowhere to publish it.
    if (form.approvalMode === "auto" && form.accountIds.length === 0) {
      toast({
        title: t("Automatic mode requires at least one target account — select one or switch to Manual approval."),
        variant: "destructive",
      });
      return;
    }

    // No local<->UTC conversion anymore — form.times/form.weekday ARE the
    // wire values, already local to form.timezone. (The old "must fall on
    // the same UTC day" cross-check is gone with it: that was only ever a
    // symptom of collapsing multiple local times through a single UTC
    // conversion — the server now does all zone math per posting time.)
    const postingTimes = Array.from(new Set(form.times));

    const generation_params: TrackPayload["generation_params"] = {
      aspect_ratio: form.aspectRatio,
      content_language: form.contentLanguage,
      use_text: form.useText,
      use_logo: form.useLogo,
    };
    if (form.postMood.trim()) generation_params.post_mood = form.postMood.trim();

    onSubmit({
      name: form.name.trim(),
      system_prompt: form.systemPrompt.trim(),
      cadence: form.cadence,
      posting_times: postingTimes,
      weekly_day: form.cadence === "weekly" ? form.weekday : undefined,
      timezone: form.timezone,
      approval_mode: form.approvalMode,
      account_ids: form.accountIds,
      generation_params,
      is_active: form.isActive,
    });
  }

  const update = (fields: Partial<TrackFormState>) => setForm((prev) => ({ ...prev, ...fields }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl" data-testid="dialog-track-form">
        <DialogHeader>
          <DialogTitle>{track ? t("Edit Track") : t("New Track")}</DialogTitle>
          <DialogDescription>
            {t("Configure what this track posts, how often, and whether it needs approval before publishing.")}
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-6">
          <FormSection title={t("Content and appearance")}>
            <FormField label={t("Track Name")} htmlFor="track-name">
              <Input id="track-name" value={form.name} onChange={(e) => update({ name: e.target.value })}
                placeholder={t("e.g. Daily promo posts")} maxLength={100} data-testid="input-track-name" />
            </FormField>
            <FormField label={t("System Prompt")} htmlFor="track-system-prompt">
              <Textarea id="track-system-prompt" value={form.systemPrompt} onChange={(e) => update({ systemPrompt: e.target.value })}
                placeholder={t("Describe the theme this track should post about, e.g. promotions or announcements.")}
                className="min-h-28" maxLength={2000} data-testid="textarea-track-system-prompt" />
            </FormField>
            <FormField label={t("Aspect Ratio")}>
              <AspectRatioPicker label={t("Aspect Ratio")} value={form.aspectRatio} onChange={(aspectRatio) => update({ aspectRatio })}
                options={ASPECT_RATIO_OPTIONS.map((value) => ({ value }))} />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <ContentLanguageSelect value={form.contentLanguage} onChange={(contentLanguage) => update({ contentLanguage })} />
              {/* m6 — a dropdown over the live style-catalog mood ids, not
                  free text: a typed value that doesn't match any catalog
                  id silently drops the mood's art direction server-side
                  (and, since the M6 server fix, is now rejected outright). */}
              <FormField label={t("Post Mood (optional)")} htmlFor="track-post-mood">
                <OptionSelect id="track-post-mood" testId="select-track-post-mood" value={form.postMood || DEFAULT_POST_MOOD_VALUE}
                  onChange={(value) => update({ postMood: value === DEFAULT_POST_MOOD_VALUE ? "" : value })}
                  options={[{ value: DEFAULT_POST_MOOD_VALUE, label: t("Default (promo)") }, ...postMoods.map((mood) => ({ value: mood.id, label: t(mood.label) }))]} />
              </FormField>
              <SettingRow label={t("Add text overlay")} htmlFor="track-use-text">
                <Switch id="track-use-text" checked={form.useText} onCheckedChange={(useText) => update({ useText })} data-testid="switch-track-use-text" />
              </SettingRow>
              <SettingRow label={t("Add logo overlay")} htmlFor="track-use-logo">
                <Switch id="track-use-logo" checked={form.useLogo} onCheckedChange={(useLogo) => update({ useLogo })} data-testid="switch-track-use-logo" />
              </SettingRow>
            </div>
          </FormSection>

          <FormSection title={t("Days and times")}>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label={t("Cadence")}>
                <SegmentedControl label={t("Cadence")} value={form.cadence} className="flex" onChange={(cadence) => update({ cadence })}
                  options={[{ value: "daily", label: t("Daily"), testId: "track-cadence-daily" }, { value: "weekly", label: t("Weekly"), testId: "track-cadence-weekly" }]} />
              </FormField>
              {form.cadence === "weekly" && (
                <FormField label={t("Day of the Week")} htmlFor="track-weekday">
                  <OptionSelect id="track-weekday" testId="select-track-weekday" value={String(form.weekday)} onChange={(day) => update({ weekday: Number(day) })}
                    options={WEEKDAY_KEYS.map((key, index) => ({ value: String(index), label: t(key) }))} />
                </FormField>
              )}
            </div>
            {/* track.timezone is carried over as-is when editing (see
                buildInitialFormState) so this always shows the zone the
                schedule actually runs in, not wherever the editor is now. */}
            <PostingTimesField times={form.times} onChange={(times) => update({ times })}
              hint={t("Times are in {timezone}.").replace("{timezone}", form.timezone)} />
          </FormSection>

          <FormSection title={t("Target Accounts")}>
            {accountsLoading ? <LoadingState className="py-4" label={t("Loading accounts...")} /> : !accountsConfigured || accounts.length === 0 ? (
              <EmptyState compact icon={Share2} title={t("You haven't connected any social accounts yet.")}
                action={<Button type="button" variant="outline" onClick={handleGoToSocialSettings} data-testid="button-goto-social-settings">
                  {t("Connect one in Settings → Social.")}
                </Button>} />
            ) : (
              <AccountPicker selected={form.accountIds} testIdPrefix="checkbox-track-account-"
                accounts={accounts.map(({ id, platform, username, display_name }) => ({ id, platform, username, name: display_name }))}
                onToggle={(id, checked) => setForm((prev) => ({
                  ...prev, accountIds: checked ? [...prev.accountIds, id] : prev.accountIds.filter((item) => item !== id),
                }))} />
            )}
          </FormSection>

          <FormSection title={t("Approval and activation")}>
            <div role="group" aria-label={t("Approval Mode")} className="grid gap-2 sm:grid-cols-2">
              <TextChoice selected={form.approvalMode === "manual"} onClick={() => update({ approvalMode: "manual" })} data-testid="radio-approval-manual"
                label={t("Needs approval")} description={t("You approve each post before it publishes")} />
              <TextChoice selected={form.approvalMode === "auto"} onClick={() => update({ approvalMode: "auto" })} data-testid="radio-approval-auto"
                disabled={form.accountIds.length === 0} label={t("Auto-publish")}
                description={form.accountIds.length === 0 ? t("Select at least one target account to enable Automatic mode.") : t("Publishes without review")} />
            </div>
            <SettingRow label={t("Track Active")} htmlFor="track-is-active" hint={t("Inactive tracks don't generate or publish new posts.")}>
              <Switch id="track-is-active" checked={form.isActive} onCheckedChange={(isActive) => update({ isActive })} data-testid="switch-track-is-active" />
            </SettingRow>
          </FormSection>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} data-testid="button-cancel-track-form">
            {t("Cancel")}
          </Button>
          <Button type="button" onClick={handleSubmit} disabled={submitting} data-testid="button-submit-track-form">
            {submitting && <Spinner />}
            {track ? t("Save Changes") : t("Create Track")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HistoryRow({ item, onRetry, busy }: { item: AutoPostItemRow; onRetry: (id: string) => void; busy: boolean }) {
  const { t, language } = useTranslation();
  const meta = getStatusMeta(item.status, t);
  const thumb = item.post?.thumbnail_url || item.post?.image_url;

  return (
    <li className="flex items-center gap-3 px-4 py-3" data-testid={`history-item-${item.id}`}>
      <div className="size-12 shrink-0 overflow-hidden rounded-md bg-muted">
        {thumb && <img src={thumb} alt="" className="h-full w-full object-cover" />}
      </div>
      <div className="min-w-0 flex-1 text-sm">
        <p className="truncate font-medium">{item.track?.name ?? t("Post")}</p>
        <p className="text-muted-foreground">{new Date(item.scheduled_for).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" })}</p>
        {item.status === "failed" && item.error_message && <p className="mt-1 text-destructive">{item.error_message}</p>}
      </div>
      <Badge variant={meta.variant}>{meta.spinning && <Spinner />}{meta.label}</Badge>
      {item.status === "failed" && (
        <IconAction icon={RotateCcw} label={t("Retry")} onClick={() => onRetry(item.id)} disabled={busy} data-testid={`button-retry-${item.id}`} />
      )}
      {item.status === "published" && item.post?.image_url && (
        <Button asChild variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground">
          <a href={item.post.image_url} target="_blank" rel="noopener noreferrer" aria-label={t("View image")} data-testid={`link-view-image-${item.id}`}>
            <ExternalLink aria-hidden="true" />
          </a>
        </Button>
      )}
    </li>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function AutopilotPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { t, language } = useTranslation();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingTrack, setEditingTrack] = useState<AutoPostTrack | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  // m2 — the global queryClient default is staleTime: Infinity / refetchOnWindowFocus:
  // false (see client/src/lib/queryClient.ts), which is right for most of the
  // app but leaves this page's approval queue and track health frozen at
  // whatever it looked like on mount — for an unattended, minutes-long cron
  // sweep, that means real status changes (a generation finishing, an
  // auto-pause tripping) never show up without a manual page reload. These
  // three queries opt back into polling + refocus refetch.
  const tracksQuery = useQuery<{ tracks: AutoPostTrack[] }>({
    queryKey: ["/api/autopost/tracks"],
    enabled: !!user,
    refetchInterval: 60_000,
    // staleTime 0 overrides the global Infinity — without it the focus
    // refetch below is inert (focus refetches only run for STALE queries).
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  const queueQuery = useQuery<{ items: AutoPostItemRow[] }>({
    queryKey: ["/api/autopost/items", "awaiting_approval"],
    queryFn: () => apiRequest("GET", "/api/autopost/items?status=awaiting_approval&limit=50").then((r) => r.json()),
    enabled: !!user,
    refetchInterval: 60_000,
    // staleTime 0 overrides the global Infinity — without it the focus
    // refetch below is inert (focus refetches only run for STALE queries).
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  const historyQuery = useQuery<{ items: AutoPostItemRow[] }>({
    queryKey: ["/api/autopost/items", "history"],
    queryFn: () => apiRequest("GET", "/api/autopost/items?limit=50").then((r) => r.json()),
    enabled: !!user,
    refetchInterval: 60_000,
    // staleTime 0 overrides the global Infinity — without it the focus
    // refetch below is inert (focus refetches only run for STALE queries).
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  const accountsQuery = useQuery<SocialAccountsResponse>({
    queryKey: ["/api/social/accounts"],
    enabled: !!user,
  });

  const tracks = tracksQuery.data?.tracks ?? [];
  const queueItems = queueQuery.data?.items ?? [];
  const historyItems = (historyQuery.data?.items ?? []).filter((item) => item.status !== "awaiting_approval");
  const accounts = (accountsQuery.data?.accounts ?? []).filter((a) => a.is_active);
  const accountsConfigured = accountsQuery.data?.configured ?? false;

  function invalidateItems() {
    queryClient.invalidateQueries({ queryKey: ["/api/autopost/items"] });
  }

  const createTrackMutation = useMutation({
    mutationFn: async (payload: TrackPayload) => {
      const res = await apiRequest("POST", "/api/autopost/tracks", payload);
      return res.json() as Promise<{ track: AutoPostTrack }>;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/autopost/tracks"] });
    },
    onError: (error: Error) => {
      toast({ title: t("Failed to create track"), description: error.message, variant: "destructive" });
    },
  });

  const updateTrackMutation = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Partial<TrackPayload> }) => {
      const res = await apiRequest("PATCH", `/api/autopost/tracks/${id}`, patch);
      return res.json() as Promise<{ track: AutoPostTrack }>;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/autopost/tracks"] });
    },
    onError: (error: Error) => {
      toast({ title: t("Failed to update track"), description: error.message, variant: "destructive" });
    },
  });

  const deleteTrackMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/autopost/tracks/${id}`);
    },
    onSuccess: () => {
      toast({ title: t("Track deleted") });
      queryClient.invalidateQueries({ queryKey: ["/api/autopost/tracks"] });
    },
    onError: (error: Error) => {
      toast({ title: t("Failed to delete track"), description: error.message, variant: "destructive" });
    },
  });

  const approveItemMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/autopost/items/${id}/approve`);
      return res.json();
    },
    onSuccess: () => {
      toast({ title: t("Post approved") });
      invalidateItems();
    },
    onError: (error: Error) => {
      toast({ title: t("Failed to approve post"), description: error.message, variant: "destructive" });
    },
  });

  const rejectItemMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/autopost/items/${id}/reject`);
      return res.json();
    },
    onSuccess: () => {
      toast({ title: t("Post rejected") });
      invalidateItems();
    },
    onError: (error: Error) => {
      toast({ title: t("Failed to reject post"), description: error.message, variant: "destructive" });
    },
  });

  const retryItemMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/autopost/items/${id}/retry`);
      return res.json();
    },
    onSuccess: (data: { item?: AutoPostItem }) => {
      // The route re-enters the item where it belongs: 'queued' (regenerate),
      // 'approved' (re-publish), or 'awaiting_approval' (never-approved
      // manual-mode item with an existing post — back to the review queue).
      const status = data?.item?.status;
      const title =
        status === "approved"
          ? t("Retrying publish")
          : status === "awaiting_approval"
            ? t("Sent to the approval queue")
            : t("Retry queued");
      toast({ title });
      invalidateItems();
    },
    onError: (error: Error) => {
      toast({ title: t("Failed to retry post"), description: error.message, variant: "destructive" });
    },
  });

  function handleNewTrack() {
    setEditingTrack(null);
    setDialogOpen(true);
  }

  function handleEditTrack(track: AutoPostTrack) {
    setEditingTrack(track);
    setDialogOpen(true);
  }

  function handleToggleActive(track: AutoPostTrack) {
    updateTrackMutation.mutate({ id: track.id, patch: { is_active: !track.is_active } });
  }

  function handleReactivate(track: AutoPostTrack) {
    updateTrackMutation.mutate(
      { id: track.id, patch: { is_active: true } },
      { onSuccess: () => toast({ title: t("Track reactivated") }) },
    );
  }

  function handleConfirmDelete() {
    if (!pendingDeleteId) return;
    deleteTrackMutation.mutate(pendingDeleteId);
    setPendingDeleteId(null);
  }

  function handleFormSubmit(payload: TrackPayload) {
    if (editingTrack) {
      updateTrackMutation.mutate(
        { id: editingTrack.id, patch: payload },
        {
          onSuccess: () => {
            toast({ title: t("Track updated") });
            setDialogOpen(false);
          },
        },
      );
    } else {
      createTrackMutation.mutate(payload, {
        onSuccess: () => {
          toast({ title: t("Track created") });
          setDialogOpen(false);
        },
      });
    }
  }

  const approvingId = approveItemMutation.isPending ? approveItemMutation.variables : null;
  const rejectingId = rejectItemMutation.isPending ? rejectItemMutation.variables : null;
  const retryingId = retryItemMutation.isPending ? retryItemMutation.variables : null;

  return (
    <Page testId="autopilot-page" className="space-y-10">
      <PageHeader title={t("Autopilot")} description={t("Automatically generate and publish posts on a schedule.")} actions={
        <Button onClick={handleNewTrack} data-testid="button-new-track"><Plus aria-hidden="true" />{t("New Track")}</Button>
      } />

      <Section title={t("Tracks")} id="tracks-heading">
        {tracksQuery.isLoading ? <LoadingState /> : tracksQuery.isError ? (
          <Alert variant="destructive">{t("Failed to load tracks.")}</Alert>
        ) : tracks.length === 0 ? (
          <EmptyState icon={Bot} title={t("No tracks yet. Create one to start generating posts automatically.")} testId="text-tracks-empty" />
        ) : (
          <div className={trackGridClass} data-testid="tracks-grid">
            {tracks.map((track) => (
              <TrackCard key={track.id} testId={`track-card-${track.id}`} name={track.name} description={track.system_prompt}
                state={<Switch checked={track.is_active} onCheckedChange={() => handleToggleActive(track)} aria-label={`${t("Track Active")}: ${track.name}`}
                  data-testid={`switch-track-active-${track.id}`} />}
                schedule={formatCadenceSummary(track, t)}
                mode={track.approval_mode === "auto" ? t("Auto-publish") : t("Needs approval")}
                next={track.is_active && `${t("Next post")}: ${track.next_slot_at
                  ? new Date(track.next_slot_at).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" }) : t("Not scheduled")}`}
                problem={<>
                  {track.account_ids.length === 0 && <p className="text-warning">{t("Publishing will fail until you select at least one account.")}</p>}
                  {track.paused_reason && <p className="text-destructive">{t("Track paused")}: {track.paused_reason}</p>}
                </>}
                actions={<>
                  <Button size="sm" variant="secondary" onClick={() => handleEditTrack(track)} data-testid={`button-edit-track-${track.id}`}>{t("Edit")}</Button>
                  {track.paused_reason && <Button size="sm" variant="ghost" onClick={() => handleReactivate(track)} data-testid={`button-reactivate-${track.id}`}>
                    <RotateCcw aria-hidden="true" />{t("Reactivate")}
                  </Button>}
                  <IconAction className="ml-auto" icon={Trash2} label={t("Delete track")} onClick={() => setPendingDeleteId(track.id)}
                    data-testid={`button-delete-track-${track.id}`} />
                </>} />
            ))}
          </div>
        )}
      </Section>

      <Section title={t("Approval Queue")} description={t("Review generated posts before they publish.")} id="queue-heading">
        {queueQuery.isLoading ? <LoadingState /> : queueQuery.isError ? (
          <Alert variant="destructive">{t("Failed to load items.")}</Alert>
        ) : queueItems.length === 0 ? (
          <EmptyState compact icon={ListChecks} title={t("No items awaiting approval.")} testId="text-queue-empty" />
        ) : (
          <div className={postGridClass} data-testid="approval-queue-list">
            {queueItems.map((item) => {
              const busy = approvingId === item.id || rejectingId === item.id;
              return (
                <PostTile key={item.id} testId={`queue-item-${item.id}`} imageUrl={item.post?.thumbnail_url || item.post?.image_url}
                  caption={item.post?.caption || t("No caption yet")}
                  kind={item.track?.name && <Badge variant="overlay" className="max-w-full"><span className="truncate">{item.track.name}</span></Badge>}
                  meta={new Date(item.scheduled_for).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" })}
                  footer={<>
                    <Button size="sm" className="flex-1" onClick={() => approveItemMutation.mutate(item.id)} disabled={busy} data-testid={`button-approve-${item.id}`}>{t("Approve")}</Button>
                    <Button size="sm" variant="outline" className="flex-1" onClick={() => rejectItemMutation.mutate(item.id)} disabled={busy} data-testid={`button-reject-${item.id}`}>{t("Reject")}</Button>
                  </>} />
              );
            })}
          </div>
        )}
      </Section>

      <Section title={t("History")} description={t("Recent activity across all your tracks.")} id="history-heading">
        {historyQuery.isLoading ? <LoadingState /> : historyQuery.isError ? (
          <Alert variant="destructive">{t("Failed to load items.")}</Alert>
        ) : historyItems.length === 0 ? (
          <EmptyState compact icon={History} title={t("No history yet.")} testId="text-history-empty" />
        ) : (
          <Card>
            <ul className="divide-y divide-card-border" data-testid="history-list">
              {historyItems.map((item) => (
                <HistoryRow key={item.id} item={item} onRetry={(id) => retryItemMutation.mutate(id)} busy={retryingId === item.id} />
              ))}
            </ul>
          </Card>
        )}
      </Section>

      <TrackFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        track={editingTrack}
        accounts={accounts}
        accountsConfigured={accountsConfigured}
        accountsLoading={accountsQuery.isLoading}
        submitting={createTrackMutation.isPending || updateTrackMutation.isPending}
        onSubmit={handleFormSubmit}
      />

      <ConfirmDialog open={pendingDeleteId !== null} onClose={() => setPendingDeleteId(null)} onConfirm={handleConfirmDelete} destructive
        title={t("Delete this track?")} confirmLabel={t("Delete Track")}
        description={t("This will permanently delete the track and its scheduling history. Posts already generated will remain in your library.")} />
    </Page>
  );
}
