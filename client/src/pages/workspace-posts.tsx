import { PostKindBadge } from "@/components/post-kind-badge";
import { MediaDropzone } from "@/components/ui/media-dropzone";
import { SegmentedControl } from "@/components/ui/choice";
import { FormField } from "@/components/ui/form-field";
import { LoadingState } from "@/components/ui/spinner";
import { Pager } from "@/components/ui/pager";
import { IconAction } from "@/components/ui/icon-action";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { PostTile, postGridClass } from "@/components/ui/post-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { Page, PageHeader } from "@/components/ui/page";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CircleAlert, ImageIcon, ImagePlus, Images, Plus, RefreshCw, RotateCcw, Trash2, Video } from "lucide-react";
import { publicationLabels, PublicationBadge } from "@/components/publication-badge";
import { useMenuHidden } from "@/components/ui/sidebar";
import { useWorkspaceGeneration, WorkspaceGenerateDialog } from "@/components/workspace-generation";
import { WorkspaceCarouselOrder, WorkspacePostMediaPreview, workspacePostImages } from "@/components/workspace-post-media";
import WorkspacePublishDialog from "@/components/workspace-publish-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { useAuth } from "@/lib/auth";
import { usePostCreator } from "@/lib/post-creator";
import { queryClient } from "@/lib/queryClient";
import { uploadViaPresign } from "@/lib/upload";
import { changeDraftFormat, createDraftEditor, draftBody, hasDraftChanges, hasOtherDraftMedia, type DraftEditor } from "@/lib/workspace-draft";
import { workspaceRequest, type WorkspaceSummary } from "@/lib/workspace";
import { roleCan } from "@shared/workspace-permissions";
import {
  workspacePostConflictSchema, workspacePostDraftSchema, workspacePostSchema, workspacePostsPageSchema, WORKSPACE_POST_PAGE_SIZE,
  workspacePostFormatSchema, workspacePostHasMedia, workspacePublicationStatusSchema, WORKSPACE_CAROUSEL_MAX_SLIDES,
  type WorkspacePost, type WorkspacePostFormat, type WorkspacePublicationStatus,
} from "@shared/workspace-posts";

const acceptedImages = "image/png,image/jpeg,image/webp";
const acceptedVideos = "video/mp4,video/quicktime";
const formatLabels: Record<WorkspacePostFormat, string> = { feed: "Feed", story: "Story", reel: "Reel" };

export default function WorkspacePostsPage({ workspace, trash = false }: { workspace: WorkspaceSummary; trash?: boolean }) {
  const { t, language } = useTranslation();
  const menuHidden = useMenuHidden();
  const { session, user } = useAuth();
  const { toast } = useToast();
  const { isOpen: draftRequested, closeCreator } = usePostCreator();
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState<DraftEditor | null>(null);
  const [preview, setPreview] = useState<WorkspacePost | null>(null);
  const [publishPost, setPublishPost] = useState<WorkspacePost | null>(null);
  const [generating, setGenerating] = useState(false);
  const pendingUpload = useRef(false);
  const canWrite = roleCan(workspace.role, "create_content");
  const canPublish = roleCan(workspace.role, "publish");
  const accessToken = session?.access_token ?? "";
  const url = `/api/workspaces/${workspace.id}/posts`;
  const queryKey = [url, user?.id] as const;
  const generation = useWorkspaceGeneration(workspace.id, accessToken, user?.id ?? "");
  const sources = generation.data?.sources ?? [];
  function publicationGuidance(status?: WorkspacePublicationStatus | null) {
    if (status === "partial") return t("Some accounts received this post. Check each account and publish only to those that missed it.");
    if (status === "submitted") return t("Zernio accepted the submission. Refresh status to check whether it was published.");
    if (status === "failed") return t("The provider reported a failure. Check the affected accounts and the provider details before trying again.");
    if (status === "unknown") return t("Check each social account before trying again to avoid duplicate posts.");
  }
  function reportPublication(status: WorkspacePublicationStatus) {
    void queryClient.invalidateQueries({ queryKey });
    toast({ title: t(publicationLabels[status]), description: publicationGuidance(status),
      variant: status === "failed" ? "destructive" : "default" });
  }

  const posts = useQuery({
    queryKey: [...queryKey, trash, page],
    queryFn: async ({ signal }) => workspacePostsPageSchema.parse(
      await workspaceRequest(accessToken, "GET", `${url}?page=${page}&view=${trash ? "trash" : "active"}&include_revision=1`, { signal }),
    ),
    enabled: Boolean(accessToken),
    staleTime: 0,
    refetchOnWindowFocus: true,
    gcTime: 0,
  });
  const save = useMutation({
    mutationFn: async (input: DraftEditor) => workspacePostSchema.parse(await workspaceRequest(
      accessToken,
      input.isNew ? "POST" : "PUT",
      `${input.isNew ? url : `${url}/${input.id}`}?include_revision=1`,
      { body: {
        ...draftBody(input),
        ...(input.isNew ? { id: input.id } : { expected_revision: input.revision }),
      } },
    )),
    onSuccess: (_, input) => {
      if (input.isNew) setPage(1);
      void queryClient.invalidateQueries({ queryKey });
      setEditor(current => current?.instanceId === input.instanceId ? null : current);
      toast({ title: t("Draft saved.") });
    },
    onError: (error: Error & { status?: number; payload?: unknown }, input) => {
      const conflict = error.status === 409 ? workspacePostConflictSchema.safeParse(error.payload) : null;
      setEditor(current => {
        if (current?.instanceId !== input.instanceId) return current;
        if (conflict?.success) return { ...current, conflict: { current: conflict.data.current, copyId: crypto.randomUUID() }, error: "" };
        return { ...current, error: t(error.message) };
      });
    },
  });
  const upload = useMutation({
    mutationFn: async ({ files, initialUrls }: { instanceId: string; files: File[]; initialUrls: string[] }) => {
      const imageUrls = [...initialUrls];
      const failures: string[] = [];
      for (const file of files) {
        try {
          const imageUrl = await uploadViaPresign({ kind: "workspace-post-image", workspaceId: workspace.id, file });
          if (!imageUrls.includes(imageUrl)) imageUrls.push(imageUrl);
          else failures.push(`${file.name} · ${t("This image is already in the draft.")}`);
        } catch (error) {
          failures.push(`${file.name} · ${error instanceof Error ? error.message : t("Image upload failed.")}`);
        }
      }
      return { imageUrls, error: failures.join("\n") };
    },
    onSuccess: ({ imageUrls, error }, { instanceId }) => {
      setEditor(current => current?.instanceId === instanceId
        ? { ...current, imageUrls: imageUrls.length ? imageUrls : current.imageUrls,
          videoUrl: current.format === "story" && imageUrls.length ? "" : current.videoUrl, error }
        : current);
    },
    onSettled: () => {
      pendingUpload.current = false;
    },
  });

  const uploadVideo = useMutation({
    mutationFn: ({ file }: { instanceId: string; file: File }) =>
      uploadViaPresign({ kind: "workspace-post-video", workspaceId: workspace.id, file }),
    onSuccess: (videoUrl, { instanceId }) => setEditor(current => current?.instanceId === instanceId
      ? { ...current, videoUrl, imageUrls: current.format === "story" ? [] : current.imageUrls, error: "" }
      : current),
    onError: (error: Error, { instanceId }) => setEditor(current => current?.instanceId === instanceId
      ? { ...current, error: error.message }
      : current),
    onSettled: () => {
      pendingUpload.current = false;
    },
  });

  const changeTrash = useMutation({
    mutationFn: (id: string) => workspaceRequest(accessToken, "PATCH", `${url}/${id}/trash`, {
      body: { trashed: !trash },
    }),
    onSuccess: () => {
      if (posts.data?.posts.length === 1) setPage((current) => Math.max(1, current - 1));
      void queryClient.invalidateQueries({ queryKey });
      toast({ title: t(trash ? "Draft restored." : "Draft moved to trash.") });
    },
    onError: (error: Error) => toast({ title: t("Could not update draft."), description: error.message, variant: "destructive" }),
  });

  const refreshPublication = useMutation({
    mutationFn: async (postId: string) => {
      const response = await workspaceRequest<{ status: unknown }>(
        accessToken, "POST", `${url}/${postId}/refresh-publication`,
      );
      return workspacePublicationStatusSchema.parse(response.status);
    },
    onSuccess: reportPublication,
    onError: (error: Error) => toast({ title: t(error.message), variant: "destructive" }),
  });

  const openDraft = useCallback((post?: WorkspacePost) => {
    setEditor(createDraftEditor(post?.id ?? crypto.randomUUID(), crypto.randomUUID(), post));
  }, []);

  useEffect(() => {
    if (!draftRequested || trash || !canWrite || generation.isPending) return;
    if (!editor && !generating && !publishPost && !preview) {
      if (sources.length) setGenerating(true);
      else openDraft();
    }
    closeCreator();
  }, [draftRequested, trash, canWrite, generation.isPending, sources.length, openDraft, closeCreator, editor, generating, publishPost, preview]);

  function submitDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || editor.conflict || !canWrite || save.isPending || pendingUpload.current) return;
    saveDraft(editor);
  }

  function saveDraft(draft: DraftEditor) {
    if (!workspacePostDraftSchema.safeParse(draftBody(draft)).success) {
      setEditor(current => current && { ...current, error: t("Enter a caption and, if provided, valid HTTPS media URLs.") });
      return;
    }
    if (hasOtherDraftMedia(draft) && !window.confirm(t("Save this format and discard media kept in the other formats?"))) return;
    setEditor(current => current && { ...current, error: "" });
    save.mutate(draft);
  }

  function saveAsNewDraft() {
    if (!editor?.conflict || !canWrite || save.isPending || pendingUpload.current) return;
    const copy = { ...editor, id: editor.conflict.copyId, isNew: true, revision: undefined, conflict: undefined };
    saveDraft(copy);
  }

  function useLatestDraft() {
    if (!editor?.conflict || save.isPending || pendingUpload.current || !window.confirm(t("Discard your changes and open the saved version?"))) return;
    const { current } = editor.conflict;
    if (current.publication_status) {
      setPreview(current);
      setEditor(null);
    } else {
      openDraft(current);
    }
    void queryClient.invalidateQueries({ queryKey });
  }

  function uploadImages(files: File[], append: boolean) {
    if (!editor || !canWrite || save.isPending || pendingUpload.current || !files.length) return;
    const initialUrls = append ? editor.imageUrls.map(url => url.trim()).filter(Boolean) : [];
    if (initialUrls.length + files.length > WORKSPACE_CAROUSEL_MAX_SLIDES) {
      setEditor({ ...editor, error: t("A carousel can contain up to 10 images.") });
      return;
    }
    if ((!append && editor.imageUrls.length > 0 || editor.format === "story" && editor.videoUrl)
      && !confirmMediaDiscard()) return;
    pendingUpload.current = true;
    setEditor({ ...editor, error: "" });
    upload.mutate({ instanceId: editor.instanceId, files, initialUrls });
  }

  function chooseVideo([file]: File[]) {
    if (!editor || !file || !canWrite || save.isPending || pendingUpload.current) return;
    if ((editor.videoUrl || editor.format === "story" && editor.imageUrls.length > 0) && !confirmMediaDiscard()) return;
    pendingUpload.current = true;
    setEditor({ ...editor, error: "" });
    uploadVideo.mutate({ instanceId: editor.instanceId, file });
  }

  function changeFormat(format: WorkspacePostFormat) {
    if (!editor || draftBusy || pendingUpload.current) return;
    setEditor(changeDraftFormat(editor, format));
  }

  function confirmMediaDiscard() {
    return window.confirm(t("Discard this media from the draft?"));
  }

  function changeVideoUrl(videoUrl: string) {
    if (!editor) return;
    const replacesImage = editor.format === "story" && Boolean(videoUrl) && editor.imageUrls.length > 0;
    if (replacesImage && !confirmMediaDiscard()) return;
    setEditor({ ...editor, videoUrl, imageUrls: replacesImage ? [] : editor.imageUrls });
  }

  function changeImageUrl(imageUrl: string) {
    if (!editor) return;
    const replacesVideo = editor.format === "story" && Boolean(imageUrl) && Boolean(editor.videoUrl);
    if (replacesVideo && !confirmMediaDiscard()) return;
    setEditor({ ...editor, imageUrls: imageUrl ? [imageUrl] : [], videoUrl: replacesVideo ? "" : editor.videoUrl });
  }

  const totalPages = Math.ceil((posts.data?.totalCount ?? 0) / WORKSPACE_POST_PAGE_SIZE);
  const editingCarousel = Boolean(editor && editor.imageUrls.length > 1);
  const draftBusy = save.isPending || upload.isPending || uploadVideo.isPending;
  const confirmDiscard = useUnsavedChanges(draftBusy || Boolean(editor && hasDraftChanges(editor)));
  function closeDraft() {
    if (!pendingUpload.current && !draftBusy && confirmDiscard()) setEditor(null);
  }
  const guidance = publicationGuidance(preview?.publication_status);

  const refreshable = (post: WorkspacePost) => canPublish && !trash &&
    (post.publication_status === "submitted" || post.publication_status === "sending" || post.publication_status === "unknown");

  return (
    <Page testId={trash ? "workspace-trash-page" : "workspace-posts-page"}>
      <PageHeader title={t(trash ? "Trash" : "Posts")} eyebrow={menuHidden && workspace.name} actions={canWrite && !trash && <>
        {/* The menu has the main button; it is repeated here only when the menu is out of sight. */}
        {sources.length > 0 && (
          <Button onClick={() => openDraft()} variant="outline" data-testid="workspace-new-draft">{t("New draft")}</Button>
        )}
        {menuHidden && (
          <Button variant="brand" onClick={() => sources.length ? setGenerating(true) : openDraft()} data-testid="workspace-new-post">
            <Plus aria-hidden="true" />{t(sources.length ? "New Post" : "New draft")}
          </Button>
        )}
      </>} />

      {posts.isPending ? <LoadingState />
        : posts.isError ? (
          <EmptyState icon={CircleAlert} title={<span role="alert">{posts.error.message}</span>}
            action={<Button variant="outline" onClick={() => void posts.refetch()}>{t("Retry")}</Button>} />
        ) : posts.data.posts.length === 0 ? (
          <EmptyState icon={trash ? Trash2 : ImageIcon} title={t(trash ? "This workspace's trash is empty." : "This workspace has no posts yet.")} />
        ) : (
          <div className={postGridClass}>
            {posts.data.posts.map((post) => {
              const editable = canWrite && !trash && !post.publication_status;
              const publishable = canPublish && !trash && workspacePostHasMedia(post) && !post.publication_status;
              return (
                <PostTile
                  key={post.id}
                  testId={`workspace-post-${post.id}`}
                  imageUrl={post.image_url}
                  videoUrl={post.video_url}
                  caption={post.caption}
                  stacked={Boolean(post.image_urls)}
                  faded={trash}
                  meta={<time dateTime={post.created_at}>{new Date(post.created_at).toLocaleDateString(language, { day: "numeric", month: "short" })}</time>}
                  openLabel={t(post.publication_status ? "View post" : editable ? "Edit draft" : "View draft")}
                  onOpen={() => editable ? openDraft(post) : setPreview(post)}
                  status={<PublicationBadge status={post.publication_status} />}
                  kind={<>
                    <PostKindBadge type={post.image_urls ? "carousel" : post.format === "feed" && post.video_url ? "video" : null} slideCount={post.image_urls?.length} />
                    {post.format !== "feed" && <Badge variant="overlay">{t(formatLabels[post.format])}</Badge>}
                  </>}
                  actions={<>
                    {refreshable(post) && <IconAction icon={RefreshCw} label={t("Refresh status")} disabled={refreshPublication.isPending}
                      onClick={() => refreshPublication.mutate(post.id)} />}
                    {canWrite && <IconAction onHover={!trash} icon={trash ? RotateCcw : Trash2} label={t(trash ? "Restore" : "Move to trash")}
                      disabled={changeTrash.isPending} onClick={() => changeTrash.mutate(post.id)} />}
                  </>}
                  footer={publishable && (
                    <Button size="sm" variant="secondary" className="w-full" onClick={() => setPublishPost(post)}>{t("Publish now")}</Button>
                  )}
                />
              );
            })}
          </div>
        )}
      <Pager page={page} totalPages={totalPages} onPage={setPage} disabled={posts.isPending || changeTrash.isPending} />

      {generating && (
        <WorkspaceGenerateDialog workspaceId={workspace.id} workspaceName={workspace.name} token={accessToken}
          sources={sources} hasLogo={Boolean(workspace.logo_url)}
          onClose={() => {
            setGenerating(false);
            void queryClient.invalidateQueries({ queryKey });
          }}
          onGenerated={() => {
            setGenerating(false);
            setPage(1);
            void queryClient.invalidateQueries({ queryKey });
            toast({ title: t("Draft saved.") });
          }} />
      )}

      {publishPost && (
        <WorkspacePublishDialog workspaceName={workspace.name} postId={publishPost.id} baseUrl={url} token={accessToken}
          format={publishPost.format} imageUrls={workspacePostImages(publishPost)} videoUrl={publishPost.video_url} caption={publishPost.caption}
          onClose={() => {
            void queryClient.invalidateQueries({ queryKey });
            setPublishPost(null);
          }}
          onPublish={status => {
            reportPublication(status);
            setPublishPost(null);
          }} />
      )}

      <Dialog open={Boolean(editor)} onOpenChange={open => { if (!open) closeDraft(); }}>
        {editor && (
          <DialogContent className="max-w-3xl" showCloseButton={!draftBusy}>
            <DialogHeader>
              <DialogTitle>{t(editor.isNew ? "New draft" : "Edit draft")}</DialogTitle>
              <DialogDescription>{workspace.name}</DialogDescription>
            </DialogHeader>
            <form onSubmit={submitDraft} className="space-y-field">
              <div className="grid gap-6 sm:grid-cols-2">
                <div className="min-w-0 space-y-3">
                  {editor.format !== "feed" && (
                    <MediaDropzone id="workspace-post-video-file" label={t("Upload video")} accept={acceptedVideos} icon={Video}
                      disabled={draftBusy} pending={uploadVideo.isPending} pendingLabel={t("Uploading video…")}
                      previewUrl={editor.videoUrl.startsWith("https://") ? editor.videoUrl : null} previewKind="video"
                      onFiles={chooseVideo} onRemove={() => {
                        if (confirmMediaDiscard()) setEditor({ ...editor, videoUrl: "", error: "" });
                      }}
                      className={editor.format === "reel" ? "aspect-square h-auto" : "h-44"} />
                  )}
                  {editingCarousel && (
                    <WorkspaceCarouselOrder imageUrls={editor.imageUrls} disabled={draftBusy}
                      onMove={(from, to) => {
                        const imageUrls = [...editor.imageUrls];
                        const [slide] = imageUrls.splice(from, 1);
                        imageUrls.splice(to, 0, slide);
                        setEditor({ ...editor, imageUrls, error: "" });
                      }}
                      onRemove={index => {
                        if (confirmMediaDiscard()) setEditor({ ...editor, imageUrls: editor.imageUrls.filter((_, i) => i !== index), error: "" });
                      }} />
                  )}
                  <MediaDropzone id="workspace-post-image-file" icon={ImagePlus} accept={acceptedImages} multiple={editor.format === "feed"}
                    label={t(editingCarousel ? "Add slides" : editor.format === "reel" ? "Upload cover" : "Upload image")}
                    hint={!editingCarousel && editor.format === "feed" ? t("Select multiple images to create a carousel.") : undefined}
                    disabled={draftBusy || editor.imageUrls.length >= WORKSPACE_CAROUSEL_MAX_SLIDES}
                    pending={upload.isPending} pendingLabel={t("Uploading images…")}
                    previewUrl={!editingCarousel && editor.imageUrls[0]?.startsWith("https://") ? editor.imageUrls[0] : null}
                    onFiles={files => uploadImages(files, editingCarousel)}
                    onRemove={() => {
                      if (confirmMediaDiscard()) setEditor({ ...editor, imageUrls: [], error: "" });
                    }}
                    className={editor.format === "feed" && !editingCarousel ? "aspect-square h-auto" : "h-36"} />
                  {editor.format === "feed" && !editingCarousel && editor.imageUrls[0]?.trim().startsWith("https://") && (
                    <MediaDropzone label={t("Add slides")} icon={Images} accept={acceptedImages} multiple disabled={draftBusy}
                      onFiles={files => uploadImages(files, true)} className="h-24" />
                  )}
                </div>
                <div className="flex min-w-0 flex-col gap-5">
                  <FormField label={t("Format")} hint={editor.format === "story"
                    ? t("Use one vertical image or one video. Stories show no caption, so it stays as an internal note.")
                    : editor.format === "reel" && t("Use one vertical 9:16 video. The image is an optional cover, used on Instagram and TikTok.")}>
                    <SegmentedControl label={t("Format")} value={editor.format} disabled={draftBusy} onChange={changeFormat} className="flex"
                      options={workspacePostFormatSchema.options.map(format => ({ value: format, label: t(formatLabels[format]) }))} />
                  </FormField>
                  <FormField label={t("Caption")} htmlFor="workspace-post-caption" className="flex flex-1 flex-col">
                    <Textarea id="workspace-post-caption" className="min-h-40 flex-1" required maxLength={2200} value={editor.caption}
                      disabled={save.isPending} onChange={(event) => {
                        const caption = event.target.value;
                        setEditor(current => current?.instanceId === editor.instanceId ? { ...current, caption } : current);
                      }} />
                  </FormField>
                  <details className="text-sm">
                    <summary className="w-fit cursor-pointer rounded-sm text-muted-foreground hover:text-foreground">{t("Use a link instead of a file")}</summary>
                    <div className="mt-3 space-y-3">
                      {editor.format !== "feed" && (
                        <FormField label={t("Video URL")} htmlFor="workspace-post-video">
                          <Input id="workspace-post-video" type="url" maxLength={2048} value={editor.videoUrl} disabled={draftBusy}
                            onChange={event => changeVideoUrl(event.target.value)} />
                        </FormField>
                      )}
                      {!editingCarousel && (
                        <FormField label={t("Image URL (optional)")} htmlFor="workspace-post-image">
                          <Input id="workspace-post-image" type="url" maxLength={2048} value={editor.imageUrls[0] ?? ""}
                            disabled={draftBusy} onChange={event => changeImageUrl(event.target.value)} />
                        </FormField>
                      )}
                    </div>
                  </details>
                </div>
              </div>
              {editor.conflict && (
                <Alert variant="warning">
                  <p>{t("This draft changed after you opened it. Your edits are still here. Compare them with the saved version below.")}</p>
                  <details className="mt-2 space-y-2">
                    <summary className="cursor-pointer font-medium">{t("View saved version")}</summary>
                    <p>{t(formatLabels[editor.conflict.current.format])}</p>
                    <WorkspacePostMediaPreview key={editor.conflict.current.revision} imageUrls={workspacePostImages(editor.conflict.current)}
                      videoUrl={editor.conflict.current.video_url} />
                    <p className="whitespace-pre-wrap break-words">{editor.conflict.current.caption}</p>
                  </details>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button type="button" variant="outline" disabled={draftBusy} onClick={useLatestDraft}>{t("Open saved version")}</Button>
                    <Button type="button" disabled={!canWrite || !editor.caption.trim() || draftBusy}
                      onClick={saveAsNewDraft}>{t("Save my edits as a new draft")}</Button>
                  </div>
                </Alert>
              )}
              {editor.error && <p role="alert" className="whitespace-pre-line text-sm text-destructive">{editor.error}</p>}
              <DialogFooter>
                <Button variant="outline" type="button" disabled={draftBusy} onClick={closeDraft}>{t("Cancel")}</Button>
                {!editor.conflict && <Button type="submit" disabled={!canWrite || !editor.caption.trim() || draftBusy}>{t("Save draft")}</Button>}
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>
      <Dialog open={Boolean(preview)} onOpenChange={(open) => { if (!open) setPreview(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t(preview?.publication_status ? "View post" : "View draft")}</DialogTitle>
            <DialogDescription>{workspace.name}</DialogDescription>
          </DialogHeader>
          {guidance && preview?.publication_status && <Alert variant="warning">
            <strong>{t(publicationLabels[preview.publication_status])}</strong> · {guidance}
          </Alert>}
          {preview && (
            <WorkspacePostMediaPreview key={preview.id} imageUrls={workspacePostImages(preview)} videoUrl={preview.video_url} />
          )}
          <p className="whitespace-pre-wrap break-words text-sm">{preview?.caption}</p>
        </DialogContent>
      </Dialog>
    </Page>
  );
}
