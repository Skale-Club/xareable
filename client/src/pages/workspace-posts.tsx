import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ImageIcon, Images, Plus, Sparkles, Video } from "lucide-react";
import { useWorkspaceGeneration, WorkspaceGenerateDialog } from "@/components/workspace-generation";
import { WorkspaceCarouselOrder, WorkspacePostMediaPreview, workspacePostImages } from "@/components/workspace-post-media";
import WorkspacePublishDialog from "@/components/workspace-publish-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { useAuth } from "@/lib/auth";
import { usePostCreator } from "@/lib/post-creator";
import { queryClient } from "@/lib/queryClient";
import { uploadViaPresign } from "@/lib/upload";
import { workspaceRequest, type WorkspaceSummary } from "@/lib/workspace";
import { roleCan } from "@shared/workspace-permissions";
import {
  workspacePostDraftSchema, workspacePostSchema, workspacePostsPageSchema, WORKSPACE_POST_PAGE_SIZE,
  workspacePostFormatSchema, workspacePostHasMedia, workspacePublicationStatusSchema, WORKSPACE_CAROUSEL_MAX_SLIDES,
  type WorkspacePost, type WorkspacePostFormat, type WorkspacePublicationStatus,
} from "@shared/workspace-posts";

type DraftEditor = { id: string; instanceId: string; isNew: boolean; caption: string; format: WorkspacePostFormat; imageUrls: string[]; videoUrl: string; error: string };
const acceptedImages = "image/png,image/jpeg,image/webp";
const acceptedVideos = "video/mp4,video/quicktime";
const formatLabels: Record<WorkspacePostFormat, string> = { feed: "Feed", story: "Story", reel: "Reel" };

function draftBody(input: DraftEditor) {
  return {
    caption: input.caption,
    image_url: input.imageUrls[0]?.trim() || null,
    image_urls: input.imageUrls.length > 1 ? input.imageUrls : null,
    format: input.format,
    video_url: input.videoUrl.trim() || null,
  };
}

const publicationLabels: Record<WorkspacePublicationStatus, string> = {
  sending: "Sending to Zernio",
  submitted: "Awaiting Zernio confirmation",
  published: "Published",
  partial: "Partially published",
  failed: "Publication failed",
  unknown: "Publication unconfirmed",
};

export default function WorkspacePostsPage({ workspace, trash = false }: { workspace: WorkspaceSummary; trash?: boolean }) {
  const { t, language } = useTranslation();
  const { session, user } = useAuth();
  const { toast } = useToast();
  const { isOpen: draftRequested, closeCreator } = usePostCreator();
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState<DraftEditor | null>(null);
  const [preview, setPreview] = useState<WorkspacePost | null>(null);
  const [publishPost, setPublishPost] = useState<WorkspacePost | null>(null);
  const [generating, setGenerating] = useState(false);
  const appendInput = useRef<HTMLInputElement>(null);
  const pendingUpload = useRef(false);
  const canWrite = roleCan(workspace.role, "create_content");
  const canPublish = roleCan(workspace.role, "publish");
  const accessToken = session?.access_token ?? "";
  const url = `/api/workspaces/${workspace.id}/posts`;
  const queryKey = [url, user?.id] as const;
  const generation = useWorkspaceGeneration(workspace.id, accessToken, user?.id ?? "");
  const sources = generation.data?.sources ?? [];

  const posts = useQuery({
    queryKey: [...queryKey, trash, page],
    queryFn: async ({ signal }) => workspacePostsPageSchema.parse(
      await workspaceRequest(accessToken, "GET", `${url}?page=${page}&view=${trash ? "trash" : "active"}`, { signal }),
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
      input.isNew ? url : `${url}/${input.id}`,
      { body: {
        ...(input.isNew ? { id: input.id } : {}),
        ...draftBody(input),
      } },
    )),
    onSuccess: (_, input) => {
      if (input.isNew) setPage(1);
      void queryClient.invalidateQueries({ queryKey });
      setEditor(current => current?.instanceId === input.instanceId ? null : current);
      toast({ title: t("Draft saved.") });
    },
    onError: (error: Error, input) => setEditor(current => current?.instanceId === input.instanceId
      ? { ...current, error: error.message }
      : current),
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
    onSuccess: status => {
      void queryClient.invalidateQueries({ queryKey });
      toast({ title: t(publicationLabels[status]) });
    },
    onError: (error: Error) => toast({ title: t(error.message), variant: "destructive" }),
  });

  const openDraft = useCallback((post?: WorkspacePost) => {
    setEditor({
      id: post?.id ?? crypto.randomUUID(),
      instanceId: crypto.randomUUID(),
      isNew: !post,
      caption: post?.caption ?? "",
      format: post?.format ?? "feed",
      imageUrls: post ? workspacePostImages(post) : [],
      videoUrl: post?.video_url ?? "",
      error: "",
    });
  }, []);

  useEffect(() => {
    if (!draftRequested || trash || !canWrite) return;
    if (sources.length) setGenerating(true);
    else openDraft();
    closeCreator();
  }, [draftRequested, trash, canWrite, sources.length, openDraft, closeCreator]);

  function submitDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || !canWrite || save.isPending || pendingUpload.current) return;
    if (!workspacePostDraftSchema.safeParse(draftBody(editor)).success) {
      setEditor({ ...editor, error: t("Enter a caption and, if provided, valid HTTPS media URLs.") });
      return;
    }
    setEditor({ ...editor, error: "" });
    save.mutate(editor);
  }

  function uploadImages(event: ChangeEvent<HTMLInputElement>, append: boolean) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!editor || !canWrite || save.isPending || pendingUpload.current || !files.length) return;
    const initialUrls = append ? editor.imageUrls.map(url => url.trim()).filter(Boolean) : [];
    if (initialUrls.length + files.length > WORKSPACE_CAROUSEL_MAX_SLIDES) {
      setEditor({ ...editor, error: t("A carousel can contain up to 10 images.") });
      return;
    }
    pendingUpload.current = true;
    setEditor({ ...editor, error: "" });
    upload.mutate({ instanceId: editor.instanceId, files, initialUrls });
  }

  function chooseVideo(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!editor || !file || !canWrite || save.isPending || pendingUpload.current) return;
    pendingUpload.current = true;
    setEditor({ ...editor, error: "" });
    uploadVideo.mutate({ instanceId: editor.instanceId, file });
  }

  function changeFormat(format: WorkspacePostFormat) {
    if (!editor) return;
    // Keep only the media that the new format accepts.
    const videoUrl = format === "feed" ? "" : editor.videoUrl;
    const imageUrls = format === "feed" ? editor.imageUrls : format === "story" && videoUrl ? [] : editor.imageUrls.slice(0, 1);
    setEditor({ ...editor, format, imageUrls, videoUrl, error: "" });
  }

  const totalPages = Math.ceil((posts.data?.totalCount ?? 0) / WORKSPACE_POST_PAGE_SIZE);
  const editingCarousel = Boolean(editor && editor.imageUrls.length > 1);
  const draftBusy = save.isPending || upload.isPending || uploadVideo.isPending;

  return (
    <div className="flex-1 overflow-auto" data-testid={trash ? "workspace-trash-page" : "workspace-posts-page"}>
      <div className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-muted-foreground">{workspace.name}</p>
            <h1 className="text-xl font-semibold tracking-tight">{t(trash ? "Trash" : "Posts")}</h1>
          </div>
          {canWrite && !trash && (
            <div className="flex flex-wrap gap-2">
              {sources.length > 0 && (
                <Button onClick={() => setGenerating(true)} className="gap-2">
                  <Sparkles className="h-4 w-4" aria-hidden="true" />{t("Generate post")}
                </Button>
              )}
              <Button onClick={() => openDraft()} variant={sources.length ? "outline" : "default"} className="gap-2" data-testid="workspace-new-draft">
                <Plus className="h-4 w-4" aria-hidden="true" />{t("New draft")}
              </Button>
            </div>
          )}
        </header>

        {posts.isPending ? (
          <p role="status" className="text-sm text-muted-foreground">{t("Loading…")}</p>
        ) : posts.isError ? (
          <div className="space-y-3">
            <p role="alert" className="text-sm text-destructive">{posts.error.message}</p>
            <Button variant="outline" onClick={() => void posts.refetch()}>{t("Retry")}</Button>
          </div>
        ) : posts.data.posts.length === 0 ? (
          <Card><CardContent className="p-6 text-muted-foreground">
            {t(trash ? "This workspace's trash is empty." : "This workspace has no posts yet.")}
          </CardContent></Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {posts.data.posts.map((post) => (
              <Card key={post.id} data-testid={`workspace-post-${post.id}`}>
                <CardContent className="space-y-3 p-4">
                  {post.video_url ? (
                    <video src={post.video_url} poster={post.image_url ?? undefined} preload="metadata" muted playsInline
                      className="aspect-square w-full rounded-md bg-muted object-contain" />
                  ) : post.image_url && (
                    <img src={post.image_url} alt="" loading="lazy" referrerPolicy="no-referrer"
                      className="aspect-square w-full rounded-md bg-muted object-contain" />
                  )}
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {post.image_urls ? (
                      <span className="inline-flex items-center gap-1">
                        <Images className="h-4 w-4" aria-hidden="true" />{post.image_urls.length} {t("slides")}
                      </span>
                    ) : post.video_url ? <Video className="h-4 w-4" aria-hidden="true" />
                      : post.image_url && <ImageIcon className="h-4 w-4" aria-hidden="true" />}
                    {post.format !== "feed" && <span>{t(formatLabels[post.format])}</span>}
                    <time dateTime={post.created_at}>{new Date(post.created_at).toLocaleDateString(language)}</time>
                    <span>{t(post.publication_status ? publicationLabels[post.publication_status] : "Draft")}</span>
                  </div>
                  <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm">{post.caption}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={() => canWrite && !trash && !post.publication_status ? openDraft(post) : setPreview(post)}>
                      {t(post.publication_status ? "View post" : canWrite && !trash ? "Edit draft" : "View draft")}
                    </Button>
                    {canPublish && !trash && workspacePostHasMedia(post) && !post.publication_status && (
                      <Button size="sm" onClick={() => setPublishPost(post)}>{t("Publish now")}</Button>
                    )}
                    {canPublish && !trash && (post.publication_status === "submitted" || post.publication_status === "sending" ||
                      (post.publication_status === "unknown" && (post.image_urls || post.format !== "feed"))) && (
                      <Button size="sm" variant="outline" disabled={refreshPublication.isPending}
                        onClick={() => refreshPublication.mutate(post.id)}>{t("Refresh status")}</Button>
                    )}
                    {canWrite && (
                      <Button variant="ghost" size="sm" disabled={changeTrash.isPending} onClick={() => changeTrash.mutate(post.id)}>
                        {t(trash ? "Restore" : "Move to trash")}
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
        {(page > 1 || totalPages > 1) && (
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={page === 1 || posts.isPending || changeTrash.isPending} onClick={() => setPage(page - 1)}>
              {t("Previous")}
            </Button>
            <Button variant="outline" disabled={page >= totalPages || posts.isPending || changeTrash.isPending} onClick={() => setPage(page + 1)}>
              {t("Next")}
            </Button>
          </div>
        )}
      </div>

      {generating && sources.length > 0 && (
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
          format={publishPost.format} imageUrls={workspacePostImages(publishPost)} videoUrl={publishPost.video_url}
          onClose={() => {
            void queryClient.invalidateQueries({ queryKey });
            setPublishPost(null);
          }}
          onPublish={status => {
            void queryClient.invalidateQueries({ queryKey });
            toast({ title: t(publicationLabels[status]) });
            setPublishPost(null);
          }} />
      )}

      <Dialog open={Boolean(editor)} onOpenChange={(open) => { if (!open && !draftBusy) setEditor(null); }}>
        {editor && (
          <DialogContent className="max-h-[90vh] overflow-y-auto" showCloseButton={!draftBusy}>
            <DialogHeader>
              <DialogTitle>{t(editor.isNew ? "New draft" : "Edit draft")}</DialogTitle>
              <DialogDescription>{workspace.name}</DialogDescription>
            </DialogHeader>
            <form onSubmit={submitDraft} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="workspace-post-format">{t("Format")}</Label>
                <select id="workspace-post-format" className="w-full rounded-md border bg-background p-2" value={editor.format}
                  disabled={draftBusy} onChange={event => changeFormat(workspacePostFormatSchema.parse(event.target.value))}>
                  {workspacePostFormatSchema.options.map(format => <option key={format} value={format}>{t(formatLabels[format])}</option>)}
                </select>
                {editor.format === "story" && <p className="text-xs text-muted-foreground">{t("Use one vertical image or one video. Stories show no caption, so it stays as an internal note.")}</p>}
                {editor.format === "reel" && <p className="text-xs text-muted-foreground">{t("Use one vertical 9:16 video. The image is an optional cover, used on Instagram and TikTok.")}</p>}
              </div>
              <div className="space-y-2">
                <Label htmlFor="workspace-post-caption">{t("Caption")}</Label>
                <Textarea id="workspace-post-caption" required maxLength={2200} value={editor.caption}
                  disabled={save.isPending} onChange={(event) => {
                    const caption = event.target.value;
                    setEditor(current => current?.instanceId === editor.instanceId ? { ...current, caption } : current);
                  }} />
              </div>
              {editor.format !== "feed" && (
                <div className="space-y-2">
                  <Label htmlFor="workspace-post-video-file">{t("Upload video")}</Label>
                  <Input id="workspace-post-video-file" type="file" accept={acceptedVideos} disabled={draftBusy} onChange={chooseVideo} />
                  {uploadVideo.isPending && <p role="status" className="text-sm text-muted-foreground">{t("Uploading video…")}</p>}
                  <Label htmlFor="workspace-post-video">{t("Video URL")}</Label>
                  <Input id="workspace-post-video" type="url" maxLength={2048} value={editor.videoUrl} disabled={draftBusy}
                    onChange={event => setEditor({ ...editor, videoUrl: event.target.value,
                      imageUrls: editor.format === "story" && event.target.value ? [] : editor.imageUrls })} />
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="workspace-post-image-file">{t(editingCarousel ? "Add slides" : editor.format === "reel" ? "Upload cover" : "Upload image")}</Label>
                <Input id="workspace-post-image-file" type="file" accept={acceptedImages} multiple={editor.format === "feed"}
                  disabled={draftBusy || editor.imageUrls.length >= WORKSPACE_CAROUSEL_MAX_SLIDES}
                  onChange={event => uploadImages(event, editingCarousel)} />
                {!editingCarousel && editor.format === "feed" && <p className="text-xs text-muted-foreground">{t("Select multiple images to create a carousel.")}</p>}
                {upload.isPending && <p role="status" className="text-sm text-muted-foreground">{t("Uploading images…")}</p>}
              </div>
              {editingCarousel ? (
                <WorkspaceCarouselOrder imageUrls={editor.imageUrls} disabled={draftBusy}
                  onMove={(from, to) => {
                    const imageUrls = [...editor.imageUrls];
                    const [slide] = imageUrls.splice(from, 1);
                    imageUrls.splice(to, 0, slide);
                    setEditor({ ...editor, imageUrls, error: "" });
                  }}
                  onRemove={index => setEditor({ ...editor, imageUrls: editor.imageUrls.filter((_, i) => i !== index), error: "" })} />
              ) : (
                <div className="space-y-2">
                  <Label htmlFor="workspace-post-image">{t("Image URL (optional)")}</Label>
                  <Input id="workspace-post-image" type="url" maxLength={2048} value={editor.imageUrls[0] ?? ""}
                    disabled={draftBusy} onChange={event => setEditor({
                      ...editor, imageUrls: event.target.value ? [event.target.value] : [],
                      videoUrl: editor.format === "story" && event.target.value ? "" : editor.videoUrl,
                    })} />
                  {editor.format === "feed" && editor.imageUrls[0]?.trim().startsWith("https://") && (
                    <>
                      <Input ref={appendInput} type="file" accept={acceptedImages} multiple className="hidden"
                        onChange={event => uploadImages(event, true)} />
                      <Button type="button" variant="outline" size="sm" disabled={draftBusy}
                        onClick={() => appendInput.current?.click()}>{t("Add slides")}</Button>
                    </>
                  )}
                </div>
              )}
              {editor.error && <p role="alert" className="whitespace-pre-line text-sm text-destructive">{editor.error}</p>}
              <DialogFooter>
                <Button variant="outline" type="button" disabled={draftBusy} onClick={() => setEditor(null)}>{t("Cancel")}</Button>
                <Button type="submit" disabled={!canWrite || !editor.caption.trim() || draftBusy}>{t("Save draft")}</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>
      <Dialog open={Boolean(preview)} onOpenChange={(open) => { if (!open) setPreview(null); }}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t(preview?.publication_status ? "View post" : "View draft")}</DialogTitle>
            <DialogDescription>{workspace.name}</DialogDescription>
          </DialogHeader>
          {preview && (
            <WorkspacePostMediaPreview key={preview.id} imageUrls={workspacePostImages(preview)} videoUrl={preview.video_url} />
          )}
          <p className="whitespace-pre-wrap break-words text-sm">{preview?.caption}</p>
        </DialogContent>
      </Dialog>
    </div>
  );
}
