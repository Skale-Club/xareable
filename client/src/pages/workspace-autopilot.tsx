import { cn } from "@/lib/utils";
import { Switch } from "@/components/ui/switch";
import { SegmentedControl } from "@/components/ui/choice";
import { FormField, SettingRow } from "@/components/ui/form-field";
import { LoadingState } from "@/components/ui/spinner";
import { Alert } from "@/components/ui/alert";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { IconAction } from "@/components/ui/icon-action";
import { PostTile, postGridClass } from "@/components/ui/post-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { Page, PageHeader, Section } from "@/components/ui/page";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Bot, CalendarClock, CircleAlert, Plus, Trash2, X } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { generationLabels, useWorkspaceGeneration } from "@/components/workspace-generation";
import { useTranslation } from "@/hooks/useTranslation";
import { AccountPicker } from "@/components/account-picker";
import { AspectRatioPicker } from "@/components/aspect-ratio-picker";
import { OptionSelect } from "@/components/ui/option-select";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { useMenuHidden } from "@/components/ui/sidebar";
import { useAuth } from "@/lib/auth";
import { queryClient } from "@/lib/queryClient";
import { workspaceRequest, type WorkspaceSummary } from "@/lib/workspace";
import {
  workspaceAutopilotPageSchema, workspaceAutopilotTrackInput, workspaceAutopilotTrackSchema,
  type WorkspaceAutopilotTrack, type WorkspaceAutopilotTrackInput,
} from "@shared/workspace-autopilot";
import type { WorkspaceGenerationSettings } from "@shared/workspace-generation";
import { workspacePublishTargetsSchema } from "@shared/workspace-posts";
import { roleCan } from "@shared/workspace-permissions";
import type { z } from "zod";

const postStates = {
  queued: "Queued", generating: "Generating", awaiting_approval: "Awaiting approval", approved: "Approved",
  publishing: "Sending to Zernio", submitted: "Awaiting Zernio confirmation", published: "Published",
  partial: "Partially published", failed: "Failed", unknown: "Publication unconfirmed", rejected: "Rejected",
};
const postTones: Record<keyof typeof postStates, BadgeProps["variant"]> = {
  queued: "secondary", generating: "secondary", awaiting_approval: "warning", approved: "default", publishing: "warning",
  submitted: "warning", published: "success", partial: "warning", failed: "destructive", unknown: "warning", rejected: "secondary",
};

function EditorSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4 border-t border-card-border pt-5 first:border-0 first:pt-0">
      <h3 className="section-title text-base">{title}</h3>
      {children}
    </section>
  );
}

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
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t(track ? "Edit track" : "New track")}</DialogTitle>
          <DialogDescription>{workspace.name}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-5">
          <fieldset disabled={save.isPending} className="min-w-0 space-y-6">
            <EditorSection title={t("Content and appearance")}>
              <FormField label={t("Track name")} htmlFor={id + "-name"}>
                <Input id={id + "-name"} value={value.name} required maxLength={100}
                  onChange={event => setValue({ ...value, name: event.target.value })} />
              </FormField>
              <FormField label={t("Creative brief")} htmlFor={id + "-brief"}>
                <Textarea id={id + "-brief"} className="min-h-28" value={value.generation.prompt} required minLength={2} maxLength={6000}
                  onChange={event => updateGeneration({ prompt: event.target.value })} />
              </FormField>
              {(sources.length > 1 || !sources.includes(value.generation.source)) && (
                <FormField label={t("Generation source")} htmlFor={id + "-source"}>
                  <OptionSelect id={id + "-source"} value={value.generation.source} onChange={source => updateGeneration({ source })}
                    options={[
                      ...(sources.includes(value.generation.source) ? [] : [{ value: value.generation.source, label: t("Unavailable"), disabled: true }]),
                      ...sources.map(source => ({ value: source, label: t(generationLabels[source]) })),
                    ]} />
                </FormField>
              )}
              <FormField label={t("Aspect ratio")}>
                <AspectRatioPicker label={t("Aspect ratio")} value={value.generation.aspect_ratio}
                  onChange={aspect_ratio => updateGeneration({ aspect_ratio })}
                  options={(["1:1", "4:5", "9:16", "16:9"] as const).map(ratio => ({ value: ratio }))} />
              </FormField>
              {(workspace.logo_url || value.generation.use_logo) && (
                <SettingRow label={t("Include logo")} htmlFor={id + "-logo"}>
                  <Switch id={id + "-logo"} checked={value.generation.use_logo} onCheckedChange={use_logo => updateGeneration({ use_logo })} />
                </SettingRow>
              )}
            </EditorSection>

            <EditorSection title={t("Days and times")}>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label={t("Cadence")}>
                  <SegmentedControl label={t("Cadence")} value={value.cadence} className="flex"
                    onChange={cadence => setValue({ ...value, cadence, weekly_day: cadence === "weekly" ? 1 : null })}
                    options={[{ value: "daily", label: t("Daily") }, { value: "weekly", label: t("Weekly") }]} />
                </FormField>
                {value.cadence === "weekly" && (
                  <FormField label={t("Day of the week")} htmlFor={id + "-weekday"}>
                    <OptionSelect id={id + "-weekday"} value={String(value.weekly_day ?? 1)}
                      onChange={day => setValue({ ...value, weekly_day: Number(day) })}
                      options={Array.from({ length: 7 }, (_, day) => ({
                        value: String(day),
                        label: new Intl.DateTimeFormat(language, { weekday: "long", timeZone: "UTC" }).format(Date.UTC(2024, 0, 7 + day)),
                      }))} />
                  </FormField>
                )}
                <FormField label={t("Time zone")} htmlFor={id + "-timezone"} className={cn(value.cadence === "weekly" && "sm:col-span-2")}>
                  <Input id={id + "-timezone"} value={value.timezone} required maxLength={100}
                    onChange={event => setValue({ ...value, timezone: event.target.value })} />
                </FormField>
              </div>
              <FormField label={t("Posting times")}>
                <div className="flex flex-wrap gap-2">
                  {value.posting_times.map((time, index) => (
                    <div className="flex items-center" key={index}>
                      <Input className="w-32" aria-label={`${t("Posting time")} ${index + 1}`} type="time" required value={time}
                        onChange={event => setValue({ ...value, posting_times: value.posting_times.map((item, position) => position === index ? event.target.value : item) })} />
                      {value.posting_times.length > 1 && <IconAction icon={X} label={`${t("Remove")} ${time}`}
                        onClick={() => setValue({ ...value, posting_times: value.posting_times.filter((_, position) => position !== index) })} />}
                    </div>
                  ))}
                  {value.posting_times.length < 4 && <Button type="button" variant="outline"
                    onClick={() => setValue({ ...value, posting_times: [...value.posting_times, ""] })}><Plus aria-hidden="true" />{t("Add time")}</Button>}
                </div>
              </FormField>
            </EditorSection>

            <EditorSection title={t("Social accounts")}>
              <AccountPicker accounts={accounts} selected={value.account_ids} onToggle={(accountId, checked) => setValue(current => ({
                ...current, account_ids: checked
                  ? [...current.account_ids.filter(item => accounts.some(option => option.id === item)), accountId]
                  : current.account_ids.filter(item => item !== accountId),
              }))} />
            </EditorSection>

            <EditorSection title={t("Approval and activation")}>
              <SegmentedControl label={t("Approval mode")} value={value.approval_mode} className="flex"
                onChange={approval_mode => setValue({ ...value, approval_mode })}
                options={[{ value: "manual", label: t("Approve before publishing") }, { value: "auto", label: t("Publish automatically") }]} />
              <SettingRow label={t("Activate track")} htmlFor={id + "-active"}>
                <Switch id={id + "-active"} checked={value.is_active} onCheckedChange={is_active => setValue({ ...value, is_active })} />
              </SettingRow>
            </EditorSection>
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
  const menuHidden = useMenuHidden();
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
    <Page testId="workspace-autopilot-page">
      <PageHeader title={t("Autopilot")} eyebrow={menuHidden && workspace.name} actions={canEditTrack && (
        <Button onClick={() => setEditor(null)}><Plus aria-hidden="true" />{t("New track")}</Button>
      )} />
      {canManage && (generation.isError || accounts.isError) && (
        <Alert variant="destructive">{t(generation.error?.message ?? accounts.error?.message ?? "")}</Alert>
      )}
      {action.isError && <Alert variant="destructive">{t(action.error.message)}</Alert>}
      {status.isPending && <LoadingState />}
      {status.isError && (
        <EmptyState icon={CircleAlert} title={<span role="alert">{t(status.error.message)}</span>}
          action={<Button variant="outline" onClick={() => void status.refetch()}>{t("Retry")}</Button>} />
      )}
      {status.data && <>
        <Section title={t("Tracks")} id="workspace-tracks-heading">
          {status.data.tracks.length === 0 ? (
            <EmptyState compact icon={Bot} title={t("No tracks yet.")} action={canManage && !canEditTrack && (
              <div className="flex flex-wrap justify-center gap-2">
                {generation.isSuccess && sources.length === 0 &&
                  <Button asChild variant="outline"><Link href="/settings?tab=generation">{t("Configure a generation source")}</Link></Button>}
                {accounts.isSuccess && accounts.data.length === 0 &&
                  <Button asChild variant="outline"><Link href="/settings?tab=social">{t("Connect social accounts")}</Link></Button>}
              </div>
            )} />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {status.data.tracks.map(track => (
                <Card key={track.id} className="flex flex-col gap-4 p-5">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="section-title min-w-0 break-words">{track.name}</h3>
                    <Badge variant={track.is_active ? "success" : "secondary"}>{t(track.is_active ? "Active" : "Paused")}</Badge>
                  </div>
                  <div className="flex-1 space-y-1 text-sm text-muted-foreground">
                    <p>{t(track.cadence === "daily" ? "Daily" : "Weekly")} · {track.posting_times.join(", ")} · {track.timezone}</p>
                    <p>{t(track.approval_mode === "manual" ? "Approve before publishing" : "Publish automatically")}</p>
                    {track.is_active && track.next_slot_at && (
                      <p className="text-foreground">{t("Next")}: <time dateTime={track.next_slot_at}>{new Date(track.next_slot_at).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" })}</time></p>
                    )}
                    {track.paused_reason && <p className="text-destructive">{t(track.paused_reason)}</p>}
                  </div>
                  {canManage && (
                    <div className="flex items-center gap-1 border-t border-card-border pt-3">
                      {canEditTrack && <Button size="sm" variant="secondary" onClick={() => setEditor(track)}>{t("Edit track")}</Button>}
                      {track.is_active && <Button size="sm" variant="ghost" disabled={action.isPending}
                        onClick={() => action.mutate({ path: `/tracks/${track.id}/pause`, method: "POST" })}>{t("Pause")}</Button>}
                      <IconAction className="ml-auto" icon={Trash2} label={t("Delete track")} onClick={() => setDeleting(track)} />
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}
        </Section>
        <Section title={t("Scheduled posts")} id="workspace-upcoming-heading">
          {status.data.items.length === 0 ? <EmptyState compact icon={CalendarClock} title={t("No scheduled posts yet.")} /> : (
            <div className={postGridClass}>
              {status.data.items.map(item => (
                <PostTile key={item.id} imageUrl={item.post?.image_url} caption={item.post?.caption}
                  meta={<time dateTime={item.scheduled_for}>{new Date(item.scheduled_for).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" })}</time>}
                  footer={<>
                    <Badge variant={postTones[item.status]}>{t(postStates[item.status])}</Badge>
                    {item.error_message && <p className="w-full text-xs text-destructive">{t(item.error_message)}</p>}
                    {canReview && (item.status === "awaiting_approval" || item.status === "approved") && (
                      <div className="flex w-full gap-2">
                        {item.status === "awaiting_approval" && item.post && <Button size="sm" className="flex-1" disabled={action.isPending}
                          onClick={() => action.mutate({ path: `/items/${item.id}/review`, method: "POST", body: { approve: true } })}>{t("Approve")}</Button>}
                        <Button size="sm" variant="outline" className="flex-1" disabled={action.isPending}
                          onClick={() => action.mutate({ path: `/items/${item.id}/review`, method: "POST", body: { approve: false } })}>{t("Reject")}</Button>
                      </div>
                    )}
                  </>} />
              ))}
            </div>
          )}
        </Section>
      </>}
      {editor !== undefined && accounts.data && <TrackEditor workspace={workspace} url={url} token={token} track={editor}
        sources={sources} accounts={accounts.data} onClose={() => setEditor(undefined)}
        onSave={() => { refresh(); setEditor(undefined); }} />}
      <ConfirmDialog open={Boolean(deleting)} onClose={() => setDeleting(undefined)} pending={action.isPending} destructive
        title={t("Delete track")} confirmLabel={t("Delete track")}
        description={`${deleting?.name} · ${t("This removes its schedule. Generated posts stay in Posts.")}`}
        onConfirm={() => deleting && action.mutate({ path: `/tracks/${deleting.id}`, method: "DELETE" })} />
    </Page>
  );
}
