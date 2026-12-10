import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ImageIcon, Plus, Sparkles } from "lucide-react";
import { useWorkspaceGeneration, WorkspaceGenerateDialog } from "@/components/workspace-generation";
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
  workspacePublicationStatusSchema, type WorkspacePublicationStatus, type WorkspacePost,
} from "@shared/workspace-posts";

type DraftEditor = { id: string; isNew: boolean; caption: string; imageUrl: string };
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
  const [formError, setFormError] = useState("");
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
        caption: input.caption,
        image_url: input.imageUrl.trim() || null,
      } },
    )),
    onSuccess: (_, input) => {
      if (input.isNew) setPage(1);
      void queryClient.invalidateQueries({ queryKey });
      setEditor(null);
      toast({ title: t("Draft saved.") });
    },
    onError: (error: Error) => setFormError(error.message),
  });
  const upload = useMutation({
    mutationFn: ({ file }: { editorId: string; file: File }) =>
      uploadViaPresign({ kind: "workspace-post-image", workspaceId: workspace.id, file }),
    onSuccess: (imageUrl, { editorId }) => {
      setEditor(current => current?.id === editorId ? { ...current, imageUrl } : current);
      setFormError("");
    },
    onError: (error: Error) => setFormError(error.message),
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
    setFormError("");
    setEditor({
      id: post?.id ?? crypto.randomUUID(),
      isNew: !post,
      caption: post?.caption ?? "",
      imageUrl: post?.image_url ?? "",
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
    if (!editor || !canWrite || save.isPending || upload.isPending) return;
    if (!workspacePostDraftSchema.safeParse({
      caption: editor.caption, image_url: editor.imageUrl.trim() || null,
    }).success) {
      setFormError(t("Enter a caption and, if provided, a valid HTTPS image URL."));
      return;
    }
    setFormError("");
    save.mutate(editor);
  }

  const totalPages = Math.ceil((posts.data?.totalCount ?? 0) / WORKSPACE_POST_PAGE_SIZE);

  return (
    <div className="flex-1 overflow-auto" data-testid={trash ? "workspace-trash-page" : "workspace-posts-page"}>
      <div className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-muted-foreground">{workspace.name}</p>
            <h1 className="text-2xl font-bold tracking-tight">{t(trash ? "Trash" : "Posts")}</h1>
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
                  {post.image_url && (
                    <img src={post.image_url} alt="" loading="lazy" referrerPolicy="no-referrer"
                      className="aspect-square w-full rounded-md bg-muted object-contain" />
                  )}
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    {post.image_url && <ImageIcon className="h-4 w-4" aria-hidden="true" />}
                    <time dateTime={post.created_at}>{new Date(post.created_at).toLocaleDateString(language)}</time>
                    <span>{t(post.publication_status ? publicationLabels[post.publication_status] : "Draft")}</span>
                  </div>
                  <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm">{post.caption}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={() => canWrite && !trash && !post.publication_status ? openDraft(post) : setPreview(post)}>
                      {t(post.publication_status ? "View post" : canWrite && !trash ? "Edit draft" : "View draft")}
                    </Button>
                    {canPublish && !trash && post.image_url && !post.publication_status && (
                      <Button size="sm" onClick={() => setPublishPost(post)}>{t("Publish now")}</Button>
                    )}
                    {canPublish && !trash && (post.publication_status === "submitted" || post.publication_status === "sending") && (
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

      <Dialog open={Boolean(editor)} onOpenChange={(open) => { if (!open && !save.isPending && !upload.isPending) setEditor(null); }}>
        {editor && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t(editor.isNew ? "New draft" : "Edit draft")}</DialogTitle>
              <DialogDescription>{workspace.name}</DialogDescription>
            </DialogHeader>
            <form onSubmit={submitDraft} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="workspace-post-caption">{t("Caption")}</Label>
                <Textarea id="workspace-post-caption" required maxLength={2200} value={editor.caption}
                  disabled={save.isPending} onChange={(event) => setEditor({ ...editor, caption: event.target.value })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="workspace-post-image-file">{t("Upload image")}</Label>
                <Input id="workspace-post-image-file" type="file" accept="image/png,image/jpeg,image/webp"
                  disabled={save.isPending || upload.isPending} onChange={event => {
                    const [file] = event.target.files ?? [];
                    event.target.value = "";
                    if (file) upload.mutate({ file, editorId: editor.id });
                  }} />
                {upload.isPending && <p role="status" className="text-sm text-muted-foreground">{t("Uploading image…")}</p>}
              </div>
              <div className="space-y-2">
                <Label htmlFor="workspace-post-image">{t("Image URL (optional)")}</Label>
                <Input id="workspace-post-image" type="url" maxLength={2048} value={editor.imageUrl}
                  disabled={save.isPending || upload.isPending} onChange={(event) => setEditor({ ...editor, imageUrl: event.target.value })} />
              </div>
              {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
              <DialogFooter>
                <Button variant="outline" type="button" disabled={save.isPending || upload.isPending} onClick={() => setEditor(null)}>{t("Cancel")}</Button>
                <Button type="submit" disabled={!canWrite || !editor.caption.trim() || save.isPending || upload.isPending}>{t("Save draft")}</Button>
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
          {preview?.image_url && (
            <img src={preview.image_url} alt="" referrerPolicy="no-referrer" className="max-h-80 w-full rounded-md object-contain" />
          )}
          <p className="whitespace-pre-wrap break-words text-sm">{preview?.caption}</p>
        </DialogContent>
      </Dialog>
    </div>
  );
}
