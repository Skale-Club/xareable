import { useId, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Bot, Plus } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { generationLabels, useWorkspaceGeneration } from "@/components/workspace-generation";
import { useTranslation } from "@/hooks/useTranslation";
import { useAuth } from "@/lib/auth";
import { queryClient } from "@/lib/queryClient";
import { workspaceRequest, type WorkspaceSummary } from "@/lib/workspace";
import {
  workspaceAutopilotPageSchema, workspaceAutopilotTrackInput, workspaceAutopilotTrackSchema,
  type WorkspaceAutopilotTrack, type WorkspaceAutopilotTrackInput,
} from "@shared/workspace-autopilot";
import type { WorkspaceGenerationSettings } from "@shared/workspace-generation";
import { SOCIAL_PLATFORM_NAMES } from "@shared/social-platforms";
import { workspacePublishTargetsSchema } from "@shared/workspace-posts";
import { roleCan } from "@shared/workspace-permissions";
import type { z } from "zod";

const postStates = {
  queued: "Queued", generating: "Generating", awaiting_approval: "Awaiting approval", approved: "Approved",
  publishing: "Sending to Zernio", submitted: "Awaiting Zernio confirmation", published: "Published",
  partial: "Partially published", failed: "Failed", unknown: "Publication unconfirmed", rejected: "Rejected",
};
const selectClass = "h-10 w-full rounded-md border bg-background px-3 text-sm";
type Accounts = z.infer<typeof workspacePublishTargetsSchema>;

function TrackEditor({ workspace, token, url, sources, accounts, track, onClose, onSave }: {
  workspace: WorkspaceSummary; token: string; url: string; sources: WorkspaceGenerationSettings["sources"];
  accounts: Accounts; track: WorkspaceAutopilotTrack | null; onClose: () => void; onSave: () => void;
}) {
  const { t, language } = useTranslation();
  const id = useId();
  const [value, setValue] = useState<WorkspaceAutopilotTrackInput>(() => track
    ? workspaceAutopilotTrackSchema.omit({ id: true, next_slot_at: true, consecutive_failures: true, paused_reason: true }).parse(track)
    : {
        name: "", cadence: "daily", timezone: workspace.timezone, posting_times: ["09:00"], weekly_day: null,
        approval_mode: "manual", account_ids: [], is_active: false,
        generation: { prompt: "", source: sources[0], use_logo: Boolean(workspace.logo_url), aspect_ratio: "1:1" },
      });
  const [formError, setFormError] = useState("");
  const save = useMutation({
    mutationFn: (body: WorkspaceAutopilotTrackInput) => workspaceRequest(
      token, track ? "PUT" : "POST", track ? `${url}/tracks/${track.id}` : `${url}/tracks`, { body },
    ),
    onSuccess: onSave,
  });
  function updateGeneration(update: Partial<WorkspaceAutopilotTrackInput["generation"]>) {
    setValue(current => ({ ...current, generation: { ...current.generation, ...update } }));
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = workspaceAutopilotTrackInput.safeParse(value);
    if (!parsed.success || !sources.includes(value.generation.source) ||
        !value.account_ids.every(accountId => accounts.some(account => account.id === accountId))) {
      setFormError(t("Enter a valid track schedule and select connected accounts."));
      return;
    }
    setFormError("");
    save.mutate(parsed.data);
  }
  return (
    <Dialog open onOpenChange={open => { if (!open && !save.isPending) onClose(); }}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg p-4 sm:max-w-2xl sm:p-6">
        <DialogHeader>
          <DialogTitle>{t(track ? "Edit track" : "New track")}</DialogTitle>
          <DialogDescription>{workspace.name}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <fieldset disabled={save.isPending} className="min-w-0 space-y-5">
            <section aria-labelledby={id + "-content-heading"} className="min-w-0 space-y-3">
              <h3 id={id + "-content-heading"} className="text-sm font-semibold">{t("Content and appearance")}</h3>
              <div className="space-y-2">
                <Label htmlFor={id + "-name"}>{t("Track name")}</Label>
                <Input id={id + "-name"} value={value.name} required maxLength={100}
                  onChange={event => setValue({ ...value, name: event.target.value })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor={id + "-brief"}>{t("Creative brief")}</Label>
                <Textarea id={id + "-brief"} value={value.generation.prompt} required minLength={2} maxLength={6000}
                  onChange={event => updateGeneration({ prompt: event.target.value })} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor={id + "-source"}>{t("Generation source")}</Label>
                  <select id={id + "-source"} className={selectClass} value={value.generation.source}
                    onChange={event => updateGeneration({ source: event.target.value as WorkspaceAutopilotTrackInput["generation"]["source"] })}>
                    {!sources.includes(value.generation.source) && <option value={value.generation.source} disabled>{t("Unavailable")}</option>}
                    {sources.map(source => <option key={source} value={source}>{t(generationLabels[source])}</option>)}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor={id + "-ratio"}>{t("Aspect ratio")}</Label>
                  <select id={id + "-ratio"} className={selectClass} value={value.generation.aspect_ratio}
                    onChange={event => updateGeneration({ aspect_ratio: event.target.value as WorkspaceAutopilotTrackInput["generation"]["aspect_ratio"] })}>
                    {["1:1", "4:5", "9:16", "16:9"].map(ratio => <option key={ratio}>{ratio}</option>)}
                  </select>
                </div>
              </div>
              {(workspace.logo_url || value.generation.use_logo) && (
                <div className="flex items-center gap-2">
                  <Checkbox id={id + "-logo"} checked={value.generation.use_logo}
                    onCheckedChange={checked => updateGeneration({ use_logo: checked === true })} />
                  <Label htmlFor={id + "-logo"}>{t("Include logo")}</Label>
                </div>
              )}
            </section>

            <section aria-labelledby={id + "-schedule-heading"} className="min-w-0 space-y-3 border-t pt-4">
              <h3 id={id + "-schedule-heading"} className="text-sm font-semibold">{t("Days and times")}</h3>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor={id + "-cadence"}>{t("Cadence")}</Label>
                  <select id={id + "-cadence"} className={selectClass} value={value.cadence}
                    onChange={event => setValue({ ...value, cadence: event.target.value === "weekly" ? "weekly" : "daily",
                      weekly_day: event.target.value === "weekly" ? 1 : null })}>
                    <option value="daily">{t("Daily")}</option><option value="weekly">{t("Weekly")}</option>
                  </select>
                </div>
                {value.cadence === "weekly" && (
                  <div className="space-y-2">
                    <Label htmlFor={id + "-weekday"}>{t("Day of the week")}</Label>
                    <select id={id + "-weekday"} className={selectClass} value={value.weekly_day ?? 1}
                      onChange={event => setValue({ ...value, weekly_day: Number(event.target.value) })}>
                      {Array.from({ length: 7 }, (_, day) => (
                        <option key={day} value={day}>
                          {new Intl.DateTimeFormat(language, { weekday: "long", timeZone: "UTC" }).format(Date.UTC(2024, 0, 7 + day))}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className={value.cadence === "weekly" ? "space-y-2 sm:col-span-2" : "space-y-2"}>
                  <Label htmlFor={id + "-timezone"}>{t("Time zone")}</Label>
                  <Input id={id + "-timezone"} value={value.timezone} required maxLength={100}
                    onChange={event => setValue({ ...value, timezone: event.target.value })} />
                </div>
              </div>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">{t("Posting times")}</legend>
                {value.posting_times.map((time, index) => (
                  <div className="flex gap-2" key={index}>
                    <Input className="min-w-0 flex-1" aria-label={`${t("Posting time")} ${index + 1}`} type="time" required value={time}
                      onChange={event => setValue({ ...value, posting_times: value.posting_times.map((item, position) => position === index ? event.target.value : item) })} />
                    {value.posting_times.length > 1 && <Button type="button" variant="outline" className="shrink-0"
                      onClick={() => setValue({ ...value, posting_times: value.posting_times.filter((_, position) => position !== index) })}>
                      {t("Remove")}
                    </Button>}
                  </div>
                ))}
                {value.posting_times.length < 4 && <Button type="button" variant="outline" size="sm"
                  onClick={() => setValue({ ...value, posting_times: [...value.posting_times, ""] })}>{t("Add time")}</Button>}
              </fieldset>
            </section>

            <section aria-labelledby={id + "-accounts-heading"} className="min-w-0 space-y-3 border-t pt-4">
              <h3 id={id + "-accounts-heading"} className="text-sm font-semibold">{t("Social accounts")}</h3>
              <div className="space-y-2">
                {accounts.map((account, index) => {
                  const accountInput = `${id}-account-${index}`;
                  return <div className="flex min-w-0 items-center gap-3 rounded-md border p-2.5" key={account.id}>
                    <Checkbox className="shrink-0" id={accountInput} checked={value.account_ids.includes(account.id)}
                      onCheckedChange={checked => setValue(current => ({
                        ...current, account_ids: checked === true
                          ? [...current.account_ids.filter(accountId => accounts.some(option => option.id === accountId)), account.id]
                          : current.account_ids.filter(accountId => accountId !== account.id),
                      }))} />
                    <Label className="min-w-0 flex-1 cursor-pointer break-words leading-normal" htmlFor={accountInput}>{account.name} · {SOCIAL_PLATFORM_NAMES[account.platform]}</Label>
                  </div>;
                })}
              </div>
            </section>

            <section aria-labelledby={id + "-approval-heading"} className="min-w-0 space-y-3 border-t pt-4">
              <h3 id={id + "-approval-heading"} className="text-sm font-semibold">{t("Approval and activation")}</h3>
              <div className="space-y-2">
                <Label htmlFor={id + "-approval"}>{t("Approval mode")}</Label>
                <select id={id + "-approval"} className={selectClass} value={value.approval_mode}
                  onChange={event => setValue({ ...value, approval_mode: event.target.value === "auto" ? "auto" : "manual" })}>
                  <option value="manual">{t("Approve before publishing")}</option>
                  <option value="auto">{t("Publish automatically")}</option>
                </select>
              </div>
              <div className="flex items-center gap-3 rounded-md border p-2.5">
                <Checkbox id={id + "-active"} checked={value.is_active}
                  onCheckedChange={checked => setValue({ ...value, is_active: checked === true })} />
                <Label htmlFor={id + "-active"}>{t("Activate track")}</Label>
              </div>
            </section>
          </fieldset>
          {(formError || save.isError) && <p role="alert" className="text-sm text-destructive">{formError || t(save.error?.message ?? "")}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>{t("Cancel")}</Button>
            <Button type="submit" disabled={save.isPending}>{t("Save track")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function WorkspaceAutopilotPage({ workspace }: { workspace: WorkspaceSummary }) {
  const { t, language } = useTranslation();
  const { user, session } = useAuth();
  const token = session?.access_token ?? "";
  const userId = user?.id ?? "";
  const url = `/api/workspaces/${workspace.id}/autopilot`;
  const queryKey = [url, userId];
  const [editor, setEditor] = useState<WorkspaceAutopilotTrack | null>();
  const [deleting, setDeleting] = useState<WorkspaceAutopilotTrack>();
  const canManage = roleCan(workspace.role, "edit_settings");
  const canReview = roleCan(workspace.role, "publish");
  const generation = useWorkspaceGeneration(workspace.id, token, userId);
  const sources = generation.data?.sources ?? [];
  const accounts = useQuery({
    queryKey: [url, userId, "accounts"],
    queryFn: async ({ signal }) => workspacePublishTargetsSchema.parse(await workspaceRequest(
      token, "GET", `/api/workspaces/${workspace.id}/posts/publish-targets`, { signal },
    )),
    enabled: Boolean(token && canManage),
  });
  const status = useQuery({
    queryKey,
    queryFn: async ({ signal }) => workspaceAutopilotPageSchema.parse(await workspaceRequest(token, "GET", url, { signal })),
    enabled: Boolean(token),
    refetchInterval: 30_000,
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey });
    void queryClient.invalidateQueries({ queryKey: [`/api/workspaces/${workspace.id}/posts`] });
  };
  const action = useMutation({
    mutationFn: ({ path, method, body }: { path: string; method: string; body?: unknown }) =>
      workspaceRequest(token, method, url + path, { body }),
    onSuccess: () => { refresh(); setDeleting(undefined); },
  });
  const canEditTrack = canManage && Boolean(sources.length && accounts.data?.length);
  return (
    <div className="flex-1 overflow-auto" data-testid="workspace-autopilot-page">
      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="text-sm text-muted-foreground">{workspace.name}</p><h1 className="text-xl font-semibold tracking-tight">{t("Autopilot")}</h1></div>
          {canEditTrack && <Button onClick={() => setEditor(null)}><Plus aria-hidden="true" />{t("New track")}</Button>}
        </header>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            {generation.isSuccess && sources.length === 0 &&
              <Button asChild variant="outline"><Link href="/settings?tab=generation">{t("Configure a generation source")}</Link></Button>}
            {accounts.isSuccess && accounts.data.length === 0 &&
              <Button asChild variant="outline"><Link href="/settings?tab=social">{t("Connect social accounts")}</Link></Button>}
            {(generation.isError || accounts.isError) && <p role="alert" className="text-sm text-destructive">
              {t(generation.error?.message ?? accounts.error?.message ?? "")}
            </p>}
          </div>
        )}
        {status.isPending && <p role="status">{t("Loading…")}</p>}
        {status.isError && <Button variant="outline" onClick={() => void status.refetch()}>{t("Retry")}</Button>}
        {status.isError && <p role="alert" className="text-sm text-destructive">{t(status.error.message)}</p>}
        {action.isError && <p role="alert" className="text-sm text-destructive">{t(action.error.message)}</p>}
        {status.data && <>
          <section className="space-y-3" aria-labelledby="workspace-tracks-heading">
            <h2 id="workspace-tracks-heading" className="text-lg font-semibold">{t("Tracks")}</h2>
            {status.data.tracks.length === 0 && <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">{t("No tracks yet.")}</p>}
            <div className="grid gap-3 md:grid-cols-2">
              {status.data.tracks.map(track => (
                <Card key={track.id}>
                  <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Bot className="h-4 w-4" />{track.name}</CardTitle></CardHeader>
                  <CardContent className="space-y-3 text-sm">
                    <p className="text-muted-foreground">{t(track.is_active ? "Active" : "Paused")} · {t(track.cadence === "daily" ? "Daily" : "Weekly")} · {track.posting_times.join(", ")} · {track.timezone}</p>
                    <p>{t(track.approval_mode === "manual" ? "Approve before publishing" : "Publish automatically")}</p>
                    {track.is_active && track.next_slot_at && <time dateTime={track.next_slot_at}>{new Date(track.next_slot_at).toLocaleString(language)}</time>}
                    {track.paused_reason && <p className="text-destructive">{t(track.paused_reason)}</p>}
                    {canManage && <div className="flex flex-wrap gap-2">
                      {canEditTrack && <Button size="sm" variant="outline" onClick={() => setEditor(track)}>{t("Edit track")}</Button>}
                      {track.is_active && <Button size="sm" variant="outline" disabled={action.isPending}
                        onClick={() => action.mutate({ path: `/tracks/${track.id}/pause`, method: "POST" })}>{t("Pause")}</Button>}
                      <Button size="sm" variant="ghost" onClick={() => setDeleting(track)}>{t("Delete track")}</Button>
                    </div>}
                  </CardContent>
                </Card>
              ))}
            </div>
          </section>
          <section className="space-y-3" aria-labelledby="workspace-upcoming-heading">
            <h2 id="workspace-upcoming-heading" className="text-lg font-semibold">{t("Scheduled posts")}</h2>
            {status.data.items.length === 0 && <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">{t("No scheduled posts yet.")}</p>}
            <div className="grid gap-3 md:grid-cols-2">
              {status.data.items.map(item => <Card key={item.id}>
                <CardContent className="space-y-3 p-4">
                  <div className="flex flex-wrap gap-2 text-sm text-muted-foreground">
                    <time dateTime={item.scheduled_for}>{new Date(item.scheduled_for).toLocaleString(language)}</time>
                    <span>{t(postStates[item.status])}</span>
                  </div>
                  {item.post?.image_url && <img className="max-h-56 w-full rounded-md bg-muted object-contain" src={item.post.image_url}
                    alt="" loading="lazy" referrerPolicy="no-referrer" />}
                  {item.post && <p className="whitespace-pre-wrap break-words text-sm">{item.post.caption}</p>}
                  {item.error_message && <p className="text-sm text-destructive">{t(item.error_message)}</p>}
                  {canReview && (item.status === "awaiting_approval" || item.status === "approved") && (
                    <div className="flex gap-2">
                      {item.status === "awaiting_approval" && item.post && <Button size="sm" disabled={action.isPending}
                        onClick={() => action.mutate({ path: `/items/${item.id}/review`, method: "POST", body: { approve: true } })}>{t("Approve")}</Button>}
                      <Button size="sm" variant="outline" disabled={action.isPending}
                        onClick={() => action.mutate({ path: `/items/${item.id}/review`, method: "POST", body: { approve: false } })}>{t("Reject")}</Button>
                    </div>
                  )}
                </CardContent>
              </Card>)}
            </div>
          </section>
        </>}
      </div>
      {editor !== undefined && accounts.data && <TrackEditor workspace={workspace} url={url} token={token} track={editor}
        sources={sources} accounts={accounts.data} onClose={() => setEditor(undefined)}
        onSave={() => { refresh(); setEditor(undefined); }} />}
      <Dialog open={Boolean(deleting)} onOpenChange={open => { if (!open && !action.isPending) setDeleting(undefined); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Delete track")}</DialogTitle>
            <DialogDescription>{deleting?.name} · {t("This removes its schedule. Generated posts stay in Posts.")}</DialogDescription>
          </DialogHeader>
          {action.isError && <p role="alert" className="text-sm text-destructive">{t(action.error.message)}</p>}
          <DialogFooter>
            <Button variant="outline" disabled={action.isPending} onClick={() => setDeleting(undefined)}>{t("Cancel")}</Button>
            <Button variant="destructive" disabled={action.isPending || !deleting}
              onClick={() => deleting && action.mutate({ path: `/tracks/${deleting.id}`, method: "DELETE" })}>{t("Delete track")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
