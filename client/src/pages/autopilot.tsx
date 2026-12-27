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

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { useAuth } from "@/lib/auth";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ContentLanguageSelect } from "@/components/ui/ContentLanguageSelect";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Bot,
  Plus,
  Pencil,
  Trash2,
  Check,
  X,
  RotateCcw,
  AlertTriangle,
  Loader2,
  Clock,
  ExternalLink,
  ChevronDown,
} from "lucide-react";
import { SocialAccountIdentity } from "@/components/social-settings-layout";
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
): { label: string; variant: "default" | "secondary" | "destructive" | "outline"; spinning: boolean } {
  switch (status) {
    case "queued":
      return { label: t("Queued"), variant: "secondary", spinning: false };
    case "generating":
      return { label: t("Generating"), variant: "secondary", spinning: true };
    case "awaiting_approval":
      return { label: t("Awaiting Approval"), variant: "outline", spinning: false };
    case "approved":
      return { label: t("Approved"), variant: "outline", spinning: false };
    case "publishing":
      return { label: t("Publishing"), variant: "secondary", spinning: true };
    case "published":
      return { label: t("Published"), variant: "default", spinning: false };
    case "rejected":
      return { label: t("Rejected"), variant: "outline", spinning: false };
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

// ── Track form dialog ────────────────────────────────────────────────────────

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
  const [advancedOpen, setAdvancedOpen] = useState(false);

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
    if (open) {
      setForm(buildInitialFormState(track));
      setAdvancedOpen(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, track?.id]);

  function updateTime(index: number, value: string) {
    setForm((prev) => ({ ...prev, times: prev.times.map((v, i) => (i === index ? value : v)) }));
  }

  function addTime() {
    setForm((prev) => (prev.times.length >= 4 ? prev : { ...prev, times: [...prev.times, "12:00"] }));
  }

  function removeTime(index: number) {
    setForm((prev) =>
      prev.times.length <= 1 ? prev : { ...prev, times: prev.times.filter((_, i) => i !== index) },
    );
  }

  function toggleAccount(id: string) {
    setForm((prev) => ({
      ...prev,
      accountIds: prev.accountIds.includes(id) ? prev.accountIds.filter((x) => x !== id) : [...prev.accountIds, id],
    }));
  }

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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-lg p-4 sm:p-6" data-testid="dialog-track-form">
        <DialogHeader>
          <DialogTitle>{track ? t("Edit Track") : t("New Track")}</DialogTitle>
          <DialogDescription>
            {t("Configure what this track posts, how often, and whether it needs approval before publishing.")}
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-5">
          <section aria-labelledby="track-content-heading" className="min-w-0 space-y-3">
            <h3 id="track-content-heading" className="text-sm font-semibold">{t("Content and appearance")}</h3>
            <div className="space-y-2">
              <Label htmlFor="track-name">{t("Track Name")}</Label>
              <Input
                id="track-name"
                value={form.name}
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                placeholder={t("e.g. Daily promo posts")}
                maxLength={100}
                data-testid="input-track-name"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="track-system-prompt">{t("System Prompt")}</Label>
              <Textarea
                id="track-system-prompt"
                value={form.systemPrompt}
                onChange={(e) => setForm((prev) => ({ ...prev, systemPrompt: e.target.value }))}
                placeholder={t("Describe the theme this track should post about, e.g. promotions or announcements.")}
                className="min-h-[90px]"
                maxLength={2000}
                data-testid="textarea-track-system-prompt"
              />
            </div>

            <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
              <CollapsibleTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="w-full justify-between px-0"
                  data-testid="button-toggle-advanced-settings"
                >
                  <span>{t("Advanced Settings")}</span>
                  <ChevronDown className={`w-4 h-4 transition-transform ${advancedOpen ? "rotate-180" : ""}`} />
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-4 pt-3">
                <div className="space-y-2">
                  <Label>{t("Aspect Ratio")}</Label>
                  <Select
                    value={form.aspectRatio}
                    onValueChange={(v) => setForm((prev) => ({ ...prev, aspectRatio: v }))}
                  >
                    <SelectTrigger data-testid="select-track-aspect-ratio">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ASPECT_RATIO_OPTIONS.map((ar) => (
                        <SelectItem key={ar} value={ar}>
                          {ar}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <ContentLanguageSelect
                  value={form.contentLanguage}
                  onChange={(v) => setForm((prev) => ({ ...prev, contentLanguage: v }))}
                  label={t("Content Language")}
                />

                <div className="space-y-2">
                  <Label htmlFor="track-post-mood">{t("Post Mood (optional)")}</Label>
                  {/* m6 — a Select over the live style-catalog mood ids, not
                      free text: a typed value that doesn't match any catalog
                      id silently drops the mood's art direction server-side
                      (and, since the M6 server fix, is now rejected outright). */}
                  <Select
                    value={form.postMood || DEFAULT_POST_MOOD_VALUE}
                    onValueChange={(v) =>
                      setForm((prev) => ({ ...prev, postMood: v === DEFAULT_POST_MOOD_VALUE ? "" : v }))
                    }
                  >
                    <SelectTrigger id="track-post-mood" data-testid="select-track-post-mood">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={DEFAULT_POST_MOOD_VALUE}>{t("Default (promo)")}</SelectItem>
                      {postMoods.map((mood) => (
                        <SelectItem key={mood.id} value={mood.id} data-testid={`select-track-post-mood-option-${mood.id}`}>
                          {t(mood.label)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex items-center justify-between">
                  <Label htmlFor="track-use-text" className="cursor-pointer">
                    {t("Add text overlay")}
                  </Label>
                  <Switch
                    id="track-use-text"
                    checked={form.useText}
                    onCheckedChange={(v) => setForm((prev) => ({ ...prev, useText: v }))}
                    data-testid="switch-track-use-text"
                  />
                </div>

                <div className="flex items-center justify-between">
                  <Label htmlFor="track-use-logo" className="cursor-pointer">
                    {t("Add logo overlay")}
                  </Label>
                  <Switch
                    id="track-use-logo"
                    checked={form.useLogo}
                    onCheckedChange={(v) => setForm((prev) => ({ ...prev, useLogo: v }))}
                    data-testid="switch-track-use-logo"
                  />
                </div>
              </CollapsibleContent>
            </Collapsible>
          </section>

          <section aria-labelledby="track-schedule-heading" className="min-w-0 space-y-3 border-t pt-4">
            <h3 id="track-schedule-heading" className="text-sm font-semibold">{t("Days and times")}</h3>
            <div className="space-y-2">
              <Label htmlFor="track-cadence">{t("Cadence")}</Label>
              <Select
                value={form.cadence}
                onValueChange={(v) => setForm((prev) => ({ ...prev, cadence: v as AutoPostTrackCadence }))}
              >
                <SelectTrigger id="track-cadence" data-testid="select-track-cadence">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="daily">{t("Daily")}</SelectItem>
                  <SelectItem value="weekly">{t("Weekly")}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {form.cadence === "weekly" && (
              <div className="space-y-2">
                <Label htmlFor="track-weekday">{t("Day of the Week")}</Label>
                <Select
                  value={String(form.weekday)}
                  onValueChange={(v) => setForm((prev) => ({ ...prev, weekday: Number(v) }))}
                >
                  <SelectTrigger id="track-weekday" data-testid="select-track-weekday">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {WEEKDAY_KEYS.map((key, idx) => (
                      <SelectItem key={key} value={String(idx)}>
                        {t(key)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-2">
              <Label>{t("Posting Times")}</Label>
              <div className="space-y-2">
                {form.times.map((time, index) => (
                  <div key={index} className="flex items-center gap-2">
                    <Input
                      type="time"
                      aria-label={t("Posting time") + " " + (index + 1)}
                      value={time}
                      onChange={(e) => updateTime(index, e.target.value)}
                      className="min-w-0 flex-1 sm:max-w-40"
                      data-testid={`input-track-time-${index}`}
                    />
                    {form.times.length > 1 && (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        onClick={() => removeTime(index)}
                        aria-label={t("Remove")}
                        data-testid={`button-remove-time-${index}`}
                      >
                        <X className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                ))}
                {form.times.length < 4 && (
                  <Button type="button" size="sm" variant="outline" onClick={addTime} data-testid="button-add-time">
                    <Plus className="w-3.5 h-3.5 mr-1" />
                    {t("Add time")}
                  </Button>
                )}
              </div>
              {/* track.timezone is carried over as-is when editing (see
                  buildInitialFormState) so this always shows the zone the
                  schedule actually runs in, not wherever the editor is now. */}
              <p className="text-xs text-muted-foreground">
                {t("Times are in {timezone}.").replace("{timezone}", form.timezone)}
              </p>
            </div>
          </section>

          <section aria-labelledby="track-accounts-heading" className="min-w-0 space-y-3 border-t pt-4">
            <h3 id="track-accounts-heading" className="text-sm font-semibold">{t("Target Accounts")}</h3>
            <div className="space-y-2">
              {accountsLoading ? (
                <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {t("Loading accounts...")}
                </div>
              ) : !accountsConfigured || accounts.length === 0 ? (
                <div className="rounded-md border border-dashed p-3 text-sm text-muted-foreground space-y-1.5">
                  <p>{t("You haven't connected any social accounts yet.")}</p>
                  <button
                    type="button"
                    className="underline hover:no-underline inline-flex items-center gap-1"
                    onClick={handleGoToSocialSettings}
                    data-testid="button-goto-social-settings"
                  >
                    {t("Connect one in Settings → Social.")}
                    <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {accounts.map((account) => (
                    <label
                      key={account.id}
                      className="flex items-center gap-3 rounded-md border p-2.5 cursor-pointer hover-elevate"
                      data-testid={`row-track-account-${account.id}`}
                    >
                      <Checkbox
                        className="shrink-0"
                        checked={form.accountIds.includes(account.id)}
                        onCheckedChange={() => toggleAccount(account.id)}
                        data-testid={`checkbox-track-account-${account.id}`}
                      />
                      <SocialAccountIdentity platform={account.platform} name={account.display_name} username={account.username} />
                    </label>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section aria-labelledby="track-approval-heading" className="min-w-0 space-y-3 border-t pt-4">
            <h3 id="track-approval-heading" className="text-sm font-semibold">{t("Approval and activation")}</h3>
            <div className="space-y-2">
              <Label id="track-approval-mode">{t("Approval Mode")}</Label>
              <RadioGroup
                aria-labelledby="track-approval-mode"
                value={form.approvalMode}
                onValueChange={(v) => setForm((prev) => ({ ...prev, approvalMode: v as AutoPostApprovalMode }))}
                className="gap-2"
              >
                <label
                  className={`flex items-center gap-2 rounded-md border p-2.5 ${
                    form.accountIds.length === 0 ? "opacity-60 cursor-not-allowed" : "cursor-pointer hover-elevate"
                  }`}
                >
                  <RadioGroupItem
                    value="auto"
                    disabled={form.accountIds.length === 0}
                    data-testid="radio-approval-auto"
                  />
                  <span className="text-sm">{t("Automatic — publishes without review")}</span>
                </label>
                <label className="flex items-center gap-2 rounded-md border p-2.5 cursor-pointer hover-elevate">
                  <RadioGroupItem value="manual" data-testid="radio-approval-manual" />
                  <span className="text-sm">{t("Manual approval — you approve each post before it publishes")}</span>
                </label>
              </RadioGroup>
              {form.accountIds.length === 0 && (
                <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  {t("Select at least one target account to enable Automatic mode.")}
                </p>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 rounded-md border p-2.5">
              <div>
                <Label htmlFor="track-is-active" className="cursor-pointer">
                  {t("Track Active")}
                </Label>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t("Inactive tracks don't generate or publish new posts.")}
                </p>
              </div>
              <Switch
                className="shrink-0"
                id="track-is-active"
                checked={form.isActive}
                onCheckedChange={(v) => setForm((prev) => ({ ...prev, isActive: v }))}
                data-testid="switch-track-is-active"
              />
            </div>
          </section>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} data-testid="button-cancel-track-form">
            {t("Cancel")}
          </Button>
          <Button type="button" onClick={handleSubmit} disabled={submitting} data-testid="button-submit-track-form">
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 mr-1 animate-spin" />
                {track ? t("Saving…") : t("Creating…")}
              </>
            ) : track ? (
              t("Save Changes")
            ) : (
              t("Create Track")
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Track card ────────────────────────────────────────────────────────────────

interface TrackCardProps {
  track: AutoPostTrack;
  onEdit: (track: AutoPostTrack) => void;
  onDelete: (id: string) => void;
  onToggleActive: (track: AutoPostTrack) => void;
  onReactivate: (track: AutoPostTrack) => void;
}

function TrackCard({ track, onEdit, onDelete, onToggleActive, onReactivate }: TrackCardProps) {
  const { t, language } = useTranslation();
  const cadenceSummary = formatCadenceSummary(track, t);
  const modeLabel = track.approval_mode === "auto" ? t("Auto-publish") : t("Needs approval");
  const nextSlotLabel = track.next_slot_at ? new Date(track.next_slot_at).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" }) : t("Not scheduled");

  return (
    <Card className="flex flex-col" data-testid={`track-card-${track.id}`}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="text-base truncate">{track.name}</CardTitle>
            <CardDescription className="line-clamp-2 mt-1">{track.system_prompt}</CardDescription>
          </div>
          <Switch
            checked={track.is_active}
            onCheckedChange={() => onToggleActive(track)}
            aria-label={t("Track Active")}
            data-testid={`switch-track-active-${track.id}`}
          />
        </div>
      </CardHeader>
      <CardContent className="space-y-3 flex-1">
        <Badge variant={track.approval_mode === "auto" ? "default" : "secondary"}>{modeLabel}</Badge>
        <div className="flex items-start gap-2 text-sm">
          <Clock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div>
            <p>{cadenceSummary}</p>
            <p className="text-xs text-muted-foreground">{t("Next post")}: {nextSlotLabel}</p>
          </div>
        </div>
        {track.account_ids.length === 0 && (
          <p className="text-xs text-amber-600 dark:text-amber-500 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            {t("Publishing will fail until you select at least one account.")}
          </p>
        )}
        {track.paused_reason && (
          <Alert variant="destructive" className="py-2.5">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle className="text-sm">{t("Track paused")}</AlertTitle>
            <AlertDescription className="text-xs space-y-2">
              <p>{track.paused_reason}</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onReactivate(track)}
                data-testid={`button-reactivate-${track.id}`}
              >
                <RotateCcw className="w-3.5 h-3.5 mr-1" />
                {t("Reactivate")}
              </Button>
            </AlertDescription>
          </Alert>
        )}
      </CardContent>
      <CardFooter className="justify-between gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onEdit(track)}
          data-testid={`button-edit-track-${track.id}`}
        >
          <Pencil className="w-3.5 h-3.5 mr-1" />
          {t("Edit")}
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-8 w-8 text-muted-foreground hover:text-destructive"
          aria-label={t("Delete")}
          onClick={() => onDelete(track.id)}
          data-testid={`button-delete-track-${track.id}`}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </CardFooter>
    </Card>
  );
}

// ── Approval queue card ──────────────────────────────────────────────────────

interface ApprovalQueueCardProps {
  item: AutoPostItemRow;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
  busy: boolean;
}

function ApprovalQueueCard({ item, onApprove, onReject, busy }: ApprovalQueueCardProps) {
  const { t, language } = useTranslation();
  const thumb = item.post?.thumbnail_url || item.post?.image_url;

  return (
    <Card data-testid={`queue-item-${item.id}`}>
      <div className="flex gap-3 p-3">
        <div className="w-16 h-16 rounded-md bg-muted overflow-hidden shrink-0">
          {thumb ? <img src={thumb} alt="" className="w-full h-full object-cover" /> : null}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          {item.track?.name && <div className="text-xs text-muted-foreground truncate">{item.track.name}</div>}
          <p className="text-sm line-clamp-2">{item.post?.caption || t("No caption yet")}</p>
          <div className="text-xs text-muted-foreground">
            {t("Scheduled for {time}").replace("{time}", new Date(item.scheduled_for).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" }))}
          </div>
        </div>
        <div className="flex flex-col gap-2 shrink-0 justify-center">
          <Button
            type="button"
            size="sm"
            onClick={() => onApprove(item.id)}
            disabled={busy}
            data-testid={`button-approve-${item.id}`}
          >
            <Check className="w-3.5 h-3.5 mr-1" />
            {t("Approve")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onReject(item.id)}
            disabled={busy}
            data-testid={`button-reject-${item.id}`}
          >
            <X className="w-3.5 h-3.5 mr-1" />
            {t("Reject")}
          </Button>
        </div>
      </div>
    </Card>
  );
}

// ── History row ──────────────────────────────────────────────────────────────

interface HistoryRowProps {
  item: AutoPostItemRow;
  onRetry: (id: string) => void;
  busy: boolean;
}

function HistoryRow({ item, onRetry, busy }: HistoryRowProps) {
  const { t, language } = useTranslation();
  const meta = getStatusMeta(item.status, t);
  const thumb = item.post?.thumbnail_url || item.post?.image_url;

  return (
    <div className="flex items-center gap-3 p-3 border-b last:border-b-0" data-testid={`history-item-${item.id}`}>
      <div className="w-10 h-10 rounded-md bg-muted overflow-hidden shrink-0">
        {thumb ? <img src={thumb} alt="" className="w-full h-full object-cover" /> : null}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <Badge variant={meta.variant} className="inline-flex items-center gap-1">
            {meta.spinning && <Loader2 className="w-3 h-3 animate-spin" />}
            {meta.label}
          </Badge>
          {item.track?.name && <span className="text-xs text-muted-foreground truncate">{item.track.name}</span>}
        </div>
        {item.status === "failed" && item.error_message && (
          <p className="text-xs text-destructive mt-1">{item.error_message}</p>
        )}
        <div className="text-xs text-muted-foreground mt-0.5">{new Date(item.scheduled_for).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" })}</div>
      </div>
      <div className="shrink-0 flex items-center gap-2">
        {item.status === "failed" && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onRetry(item.id)}
            disabled={busy}
            data-testid={`button-retry-${item.id}`}
          >
            <RotateCcw className="w-3.5 h-3.5 mr-1" />
            {t("Retry")}
          </Button>
        )}
        {item.status === "published" && item.post?.image_url && (
          <a
            href={item.post.image_url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs underline hover:no-underline inline-flex items-center gap-1"
            data-testid={`link-view-image-${item.id}`}
          >
            {t("View image")}
            <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>
    </div>
  );
}

// ── Loading skeletons ────────────────────────────────────────────────────────

function TracksSkeleton() {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {[0, 1, 2].map((i) => (
        <Card key={i}>
          <CardHeader className="pb-3">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-4 w-full mt-2" />
          </CardHeader>
          <CardContent className="space-y-2">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-1/3" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-2">
      {[0, 1, 2].map((i) => (
        <Card key={i}>
          <CardContent className="p-3">
            <div className="flex items-center gap-3">
              <Skeleton className="h-10 w-10 rounded-md shrink-0" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="h-3 w-2/3" />
              </div>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function AutopilotPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { t } = useTranslation();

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
    <div className="flex-1 overflow-auto p-6" data-testid="autopilot-page">
      <header className="mb-8 flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">
            {t("Autopilot")}
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {t("Automatically generate and publish posts on a schedule.")}
          </p>
        </div>
        <Button onClick={handleNewTrack} data-testid="button-new-track">
          <Plus className="w-4 h-4 mr-1" />
          {t("New Track")}
        </Button>
      </header>

      <section className="mb-10">
        <h2 className="text-lg font-semibold mb-3">{t("Tracks")}</h2>
        {tracksQuery.isLoading ? (
          <TracksSkeleton />
        ) : tracksQuery.isError ? (
          <p className="text-sm text-destructive">{t("Failed to load tracks.")}</p>
        ) : tracks.length === 0 ? (
          <div className="text-center py-10 text-muted-foreground border rounded-lg border-dashed" data-testid="text-tracks-empty">
            <Bot className="w-8 h-8 mx-auto mb-2 opacity-40" />
            <p>{t("No tracks yet. Create one to start generating posts automatically.")}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4" data-testid="tracks-grid">
            {tracks.map((track) => (
              <TrackCard
                key={track.id}
                track={track}
                onEdit={handleEditTrack}
                onDelete={setPendingDeleteId}
                onToggleActive={handleToggleActive}
                onReactivate={handleReactivate}
              />
            ))}
          </div>
        )}
      </section>

      <section className="mb-10">
        <h2 className="text-lg font-semibold mb-1">{t("Approval Queue")}</h2>
        <p className="text-sm text-muted-foreground mb-3">{t("Review generated posts before they publish.")}</p>
        {queueQuery.isLoading ? (
          <ListSkeleton />
        ) : queueQuery.isError ? (
          <p className="text-sm text-destructive">{t("Failed to load items.")}</p>
        ) : queueItems.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground border rounded-lg border-dashed" data-testid="text-queue-empty">
            <p>{t("No items awaiting approval.")}</p>
          </div>
        ) : (
          <div className="space-y-2" data-testid="approval-queue-list">
            {queueItems.map((item) => (
              <ApprovalQueueCard
                key={item.id}
                item={item}
                onApprove={(id) => approveItemMutation.mutate(id)}
                onReject={(id) => rejectItemMutation.mutate(id)}
                busy={approvingId === item.id || rejectingId === item.id}
              />
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="text-lg font-semibold mb-1">{t("History")}</h2>
        <p className="text-sm text-muted-foreground mb-3">{t("Recent activity across all your tracks.")}</p>
        {historyQuery.isLoading ? (
          <ListSkeleton />
        ) : historyQuery.isError ? (
          <p className="text-sm text-destructive">{t("Failed to load items.")}</p>
        ) : historyItems.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground border rounded-lg border-dashed" data-testid="text-history-empty">
            <p>{t("No history yet.")}</p>
          </div>
        ) : (
          <Card data-testid="history-list">
            {historyItems.map((item) => (
              <HistoryRow
                key={item.id}
                item={item}
                onRetry={(id) => retryItemMutation.mutate(id)}
                busy={retryingId === item.id}
              />
            ))}
          </Card>
        )}
      </section>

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

      <AlertDialog open={pendingDeleteId !== null} onOpenChange={(open) => !open && setPendingDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Delete this track?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("This will permanently delete the track and its scheduling history. Posts already generated will remain in your library.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmDelete}>{t("Delete Track")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
