import { MediaDropzone } from "@/components/ui/media-dropzone";
import { Alert } from "@/components/ui/alert";
import { FormField } from "@/components/ui/form-field";
import { LoadingState } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Page, PageHeader } from "@/components/ui/page";
import { OptionSelect } from "@/components/ui/option-select";
import { SettingsPanel, SettingsSection } from "@/components/ui/settings-panel";
import { useEffect, useState } from "react";
import { ImageIcon, Newspaper } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import type { ChampionMode, EditorialDraft, EditorialQueue } from "@shared/simulagol-editorial";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest } from "@/lib/queryClient";
import { usePostCreator } from "@/lib/post-creator";
import { useAuth } from "@/lib/auth";
import { useWorkspace } from "@/lib/workspace";
import { useTranslation } from "@/hooks/useTranslation";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { editDraft, editorialConflict, editorialForbidden, keepEdits, type LocalEdit } from "@/lib/simulagol-edits";

const endpoint = "/api/simulagol-editorial";
type Queue = EditorialQueue & { workspace_id?: string; workspaceId?: string };

function status(draft: EditorialDraft, t: (key: string) => string) {
  if (draft.publication?.status === "published") return t("Published");
  if (draft.publication?.status === "failed") return t("Publication failed");
  if (draft.publication || draft.state === "sending" || draft.state === "submitted") return t("Awaiting confirmation");
  return t(draft.state === "dismissed" ? "Dismissed" : "Awaiting review");
}

function statusTone(draft: EditorialDraft) {
  if (draft.publication?.status === "published") return "success";
  if (draft.publication?.status === "failed") return "destructive";
  return draft.state === "dismissed" ? "secondary" : "warning";
}

function readImage(file: File, t: (key: string) => string) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(t("Could not read the image.")));
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(file);
  });
}

function DraftCard({ draft, account, refresh, edit, onEdit, missing, stale, confirmDiscard }: {
  draft: EditorialDraft; account: string | null; refresh: () => Promise<{ isSuccess: boolean }>;
  edit?: LocalEdit; onEdit: (value?: LocalEdit) => void; missing: boolean; stale: boolean;
  confirmDiscard: () => boolean;
}) {
  const { t } = useTranslation();
  const { openCreator } = usePostCreator();
  const { activeWorkspace } = useWorkspace();
  const [, navigate] = useLocation();
  const caption = edit?.caption ?? draft.caption;
  const image = edit?.image;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const original = edit?.original ?? draft;
  const conflict = editorialConflict(edit, missing ? undefined : draft);
  const artwork = original.custom_artwork_url ?? original.artwork_url;
  const currentArtwork = draft.custom_artwork_url ?? draft.artwork_url;
  const [preview, setPreview] = useState<string>();
  useEffect(() => {
    if (!image) return setPreview(undefined);
    const url = URL.createObjectURL(image);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);
  useUnsavedChanges(busy);
  function change(nextCaption: string, nextImage?: File) {
    onEdit(editDraft(original, nextCaption, nextImage));
  }
  function illustrate() {
    if (activeWorkspace?.kind === "company") {
      const previous = window.location.pathname;
      navigate("/dashboard");
      if (previous === window.location.pathname) return; // Navigation was cancelled.
    }
    openCreator();
  }

  async function act(action: "save" | "publish" | "dismiss" | "retry") {
    if (busy || conflict || stale || (edit && action !== "save")) return;
    setBusy(true);
    setMessage("");
    const path = endpoint + "/drafts/" + draft.id;
    let saved = false;
    try {
      if (action === "save") {
        if (image && image.size > 5_000_000) throw new Error(t("Choose an image up to 5 MB."));
        await apiRequest("PATCH", path, {
          updated_at: original.updated_at, caption, ...(image && { artwork: await readImage(image, t) }),
        });
        saved = true;
      } else if (action === "dismiss") {
        await apiRequest("PATCH", path, { updated_at: draft.updated_at, dismiss: true });
      } else if (action === "publish") {
        await apiRequest("POST", path + "/publish", { updated_at: draft.updated_at });
      } else {
        await apiRequest("POST", path + "/retry", {});
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("Something went wrong"));
    } finally {
      const refreshed = await refresh();
      if (saved && refreshed.isSuccess) onEdit(undefined);
      setBusy(false);
    }
  }

  return <Card className="grid gap-5 p-5 sm:p-6 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:gap-8">
    {draft.state === "review" || edit ? (
      <MediaDropzone className="aspect-square h-auto w-full" label={t("Upload image")} hint={t("PNG, JPEG or WebP, up to 5 MB")} accept="image/png,image/jpeg,image/webp"
        disabled={busy || conflict} previewUrl={preview ?? artwork} onFiles={([file]) => change(caption, file)} onRemove={image && (() => change(caption))} />
    ) : artwork
      ? <img src={artwork} alt={draft.headline} loading="lazy" className="aspect-square w-full rounded-xl border bg-muted/40 object-contain" />
      : <div className="flex aspect-square items-center justify-center rounded-xl border border-dashed"><ImageIcon className="size-8 text-muted-foreground" /></div>}
    <div className="min-w-0 space-y-field">
      <div className="space-y-1.5">
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="secondary">{t(draft.category === "champion" ? "Champion" : "Illustrated news")}</Badge>
          <Badge variant={statusTone(draft)}>{status(draft, t)}</Badge>
        </div>
        <h2 className="section-title">{draft.headline}</h2>
        <a href={"https://simulagol.com/news/articles/" + draft.article_id + "/"} target="_blank" rel="noreferrer"
          className="inline-block text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">{t("View source article")}</a>
      </div>
      {draft.state === "review" || edit ? <>
        <FormField label={t("Caption")} htmlFor={"caption-" + draft.id}>
          <Textarea id={"caption-" + draft.id} className="min-h-32" value={caption} maxLength={2200} disabled={busy} readOnly={conflict}
            onChange={event => change(event.target.value, image)} />
        </FormField>
        {conflict && <Alert variant="warning">
          {t("This draft changed. Your edits are still here. Review the latest version before saving.")}
          {!missing && <>
            {currentArtwork && currentArtwork !== artwork &&
              <img src={currentArtwork} alt={draft.headline} className="mt-2 max-h-40 max-w-full rounded-md object-contain" />}
            <p className="mt-2 whitespace-pre-wrap break-words">{draft.caption}</p>
          </>}
        </Alert>}
        <div className="flex flex-wrap gap-2">
          {conflict ? <>
            {!missing && edit && draft.state === "review" && <Button variant="secondary" disabled={busy || stale}
              onClick={() => onEdit(keepEdits(edit, draft))}>{t("Keep my edits")}</Button>}
            <Button variant="ghost" disabled={busy} onClick={() => { if (confirmDiscard()) onEdit(undefined); }}>{t("Discard")}</Button>
          </> : <>
            <Button disabled={busy || stale || !account || !artwork || Boolean(edit)} onClick={() => void act("publish")}>{t("Publish to Instagram")}</Button>
            {edit && <Button variant="secondary" disabled={busy || stale} onClick={() => void act("save")}>{t("Save changes")}</Button>}
            {draft.category === "news" && <Button variant="ghost" disabled={busy} onClick={illustrate}>{t("Create illustration")}</Button>}
            <Button variant="ghost" disabled={busy || stale || Boolean(edit)} onClick={() => void act("dismiss")}>{t("Dismiss")}</Button>
          </>}
        </div>
      </> : <p className="whitespace-pre-wrap text-sm">{draft.caption}</p>}
      {draft.publication?.platform_post_url && <Button asChild variant="outline"><a href={draft.publication.platform_post_url} target="_blank" rel="noreferrer">{t("View post")}</a></Button>}
      {draft.publication?.status === "failed" && !edit && <Button variant="secondary" disabled={busy || stale || !account} onClick={() => void act("retry")}>{t("Retry")}</Button>}
      {(message || draft.publication?.error_message || draft.error_message) &&
        <p role="status" className="text-sm text-destructive">{message || draft.publication?.error_message || draft.error_message}</p>}
    </div>
  </Card>;
}

export default function SimulaGolEditorialPage() {
  const { user } = useAuth();
  const { activeWorkspace } = useWorkspace();
  return <EditorialQueuePage key={`${user?.id}:${activeWorkspace?.id}`} userId={user?.id} workspaceId={activeWorkspace?.id} />;
}

function EditorialQueuePage({ userId, workspaceId }: { userId?: string; workspaceId?: string }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState(() => new URLSearchParams(window.location.search).get("article") ?? "");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmingAuto, setConfirmingAuto] = useState(false);
  const [edits, setEdits] = useState<Record<string, LocalEdit>>({});
  const confirmDiscard = useUnsavedChanges(Object.keys(edits).length > 0);
  const queue = useQuery<Queue>({
    queryKey: [endpoint, userId, workspaceId],
    queryFn: async () => (await apiRequest("GET", endpoint)).json(),
    retry: false,
    gcTime: 0,
    refetchInterval: query => editorialForbidden(query.state.error) ? false : 30_000,
  });
  async function apply(action: () => Promise<unknown>, success: string) {
    if (busy || queue.isError) return;
    setBusy(true);
    setFeedback("");
    try {
      await action();
      setFeedback(success);
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : t("Something went wrong"));
    } finally {
      await queue.refetch();
      setBusy(false);
    }
  }
  if (queue.isPending) return <Page><LoadingState /></Page>;
  const queueWorkspace = queue.data?.workspace_id ?? queue.data?.workspaceId;
  const retry = <Button variant="outline" disabled={queue.isFetching} onClick={() => void queue.refetch()}>{t("Retry")}</Button>;
  const loadFailure = t("Could not load the editorial queue.");
  if (editorialForbidden(queue.error) || (queueWorkspace && queueWorkspace !== workspaceId)) return <Page>
    <EmptyState icon={Newspaper} title={<span role="alert">{t("Open the SimulaGol workspace as an owner or manager to access this queue.")}</span>} action={retry} />
  </Page>;
  if (!queue.data) return <Page><EmptyState icon={Newspaper} title={<span role="alert">{loadFailure}</span>} action={retry} /></Page>;
  const { drafts, mode, account, autoCompetitions } = queue.data;
  const competitionLabels: Record<string, string> = { league: t("Leagues"), cup: t("Cups"), access: t("Promotion") };
  // A refresh can move a draft off the first page. Keep local work accessible until explicitly discarded.
  const missing = Object.values(edits).filter(edit => !drafts.some(draft => draft.id === edit.original.id));
  const locked = busy || queue.isError;
  function changeMode(value: ChampionMode) {
    setConfirmingAuto(false);
    void apply(() => apiRequest("PATCH", endpoint + "/champions", { mode: value }), t("Champion settings updated."));
  }

  return <Page>
    <PageHeader title={t("SimulaGol newsroom")}
      description={account ? `${t("Official Instagram")} · ${account}` : t("Connect the official Instagram account in the SimulaGol workspace under Settings → Social.")} />
    {queue.isError && <Alert variant="warning">{loadFailure} {retry}</Alert>}
    <SettingsPanel>
      <SettingsSection id="simulagol-import" title={t("Prepare post")} onSubmit={() => {
        void apply(async () => {
          await apiRequest("POST", endpoint + "/import", { url });
          setUrl("");
        }, t("Article added to the queue."));
      }}>
        <div className="flex flex-wrap gap-2">
          <Input className="min-w-48 flex-1" aria-label={t("Article URL")} type="url" required value={url} disabled={busy} onChange={event => setUrl(event.target.value)}
            placeholder="https://simulagol.com/news/articles/..." />
          <Button type="submit" disabled={locked}>{t("Prepare post")}</Button>
        </div>
        {feedback && <p role="status" className="text-sm text-muted-foreground">{feedback}</p>}
      </SettingsSection>
      <SettingsSection id="simulagol-champions" title={t("Champion posts")}
        description={autoCompetitions.length > 0 && t("Competitions enabled for automatic publishing: {competitions}")
          .replace("{competitions}", autoCompetitions.map(value => competitionLabels[value] ?? value).join(", "))}>
        <OptionSelect label={t("Champion posts")} value={mode} disabled={locked}
          onChange={value => value === "auto" ? setConfirmingAuto(true) : changeMode(value)}
          options={[
            { value: "off", label: t("Off") },
            { value: "review", label: t("Prepare for review") },
            { value: "auto", label: t("Publish automatically"), disabled: !autoCompetitions.length },
          ]} />
      </SettingsSection>
    </SettingsPanel>
    {!drafts.length && !missing.length && <EmptyState icon={Newspaper} title={t("The queue is empty.")} />}
    {[...drafts, ...missing.map(edit => edit.original)].map((draft, index) => (
      <DraftCard key={draft.id} draft={draft} account={account} refresh={queue.refetch} stale={queue.isError} confirmDiscard={confirmDiscard}
        missing={index >= drafts.length} edit={edits[draft.id]} onEdit={edit => setEdits(current => {
          const next = { ...current };
          if (edit) next[draft.id] = edit;
          else delete next[draft.id];
          return next;
        })} />
    ))}
    <ConfirmDialog open={confirmingAuto && !locked && autoCompetitions.length > 0} onClose={() => setConfirmingAuto(false)}
      onConfirm={() => changeMode("auto")} title={t("Publish automatically")}
      description={t("Automatically publish new champions in the selected competitions?")} confirmLabel={t("Confirm")} />
  </Page>;
}
