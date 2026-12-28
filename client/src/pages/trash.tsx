import { PostKindBadge } from "@/components/post-kind-badge";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { IconAction } from "@/components/ui/icon-action";
import { PostTile, postGridClass } from "@/components/ui/post-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { Page, PageHeader } from "@/components/ui/page";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { Trash2, RotateCcw } from "lucide-react";
import { PageLoader } from "@/components/page-loader";
import { type TrashedPost, type TrashListResponse } from "@shared/schema";

export default function TrashPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { t } = useTranslation();
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const { data, isLoading, error, refetch } = useQuery<TrashListResponse>({
    queryKey: ["/api/trash"],
    staleTime: 0,
    refetchOnWindowFocus: true,
    enabled: !!user,
  });

  const posts: TrashedPost[] = data?.posts ?? [];

  async function handleRestore(id: string) {
    setBusyId(id);
    try {
      await apiRequest("POST", `/api/trash/${id}/restore`);
      toast({ title: t("Post restored"), description: t("It is back in your gallery.") });
      await queryClient.invalidateQueries({ queryKey: ["/api/trash"] });
      await queryClient.invalidateQueries({ queryKey: ["posts"] });
    } catch (err) {
      console.error("Restore failed:", err);
      toast({
        title: t("Failed to restore"),
        description: err instanceof Error ? err.message : t("Please try again."),
        variant: "destructive",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!pendingDeleteId) return;
    const id = pendingDeleteId;
    setPendingDeleteId(null);
    setBusyId(id);
    try {
      await apiRequest("DELETE", `/api/trash/${id}`);
      toast({ title: t("Post permanently deleted") });
      await queryClient.invalidateQueries({ queryKey: ["/api/trash"] });
    } catch (err) {
      console.error("Delete forever failed:", err);
      toast({
        title: t("Failed to delete"),
        description: err instanceof Error ? err.message : t("Please try again."),
        variant: "destructive",
      });
    } finally {
      setBusyId(null);
    }
  }

  if (isLoading) return <PageLoader />;

  return (
    <Page testId="trash-page">
      <PageHeader title={t("Trash")}
        description={t("Posts here will be permanently deleted after 30 days. Restore them to keep them.")} />
      {error ? <Alert variant="destructive">{t("Failed to load trash.")}
        <Button variant="ghost" onClick={() => void refetch()}>{t("Retry")}</Button></Alert>
        : posts.length === 0 ? <EmptyState icon={Trash2} title={t("Trash is empty.")} />
        : (
          <div className={postGridClass} data-testid="trash-grid">
            {posts.map((post) => (
              <PostTile key={post.id} testId={`trash-card-${post.id}`} faded imageUrl={post.image_url} caption={post.caption}
                meta={<span data-testid={`days-remaining-${post.id}`}>{t("{n} days left").replace("{n}", String(post.days_remaining))}</span>}
                kind={<PostKindBadge type={post.content_type} slideCount={post.slide_count} />}
                actions={<>
                  <IconAction icon={RotateCcw} label={t("Restore")} disabled={!!busyId}
                    onClick={() => handleRestore(post.id)} data-testid={`restore-${post.id}`} />
                  <IconAction icon={Trash2} label={t("Delete Forever")} disabled={!!busyId}
                    onClick={() => setPendingDeleteId(post.id)} data-testid={`delete-forever-${post.id}`} />
                </>} />
            ))}
          </div>
        )}
      <ConfirmDialog open={pendingDeleteId !== null} onClose={() => setPendingDeleteId(null)} onConfirm={() => void handleConfirmDelete()}
        title={t("Delete this post forever?")}
        description={t("This action cannot be undone. The image and all its versions will be permanently removed.")}
        confirmLabel={t("Delete Forever")} destructive />
    </Page>
  );
}
