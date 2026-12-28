import { LoadingState } from "@/components/ui/spinner";
import { EmptyState } from "@/components/ui/empty-state";
import { Share2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { WorkspacePostMediaPreview } from "@/components/workspace-post-media";
import { AccountPicker } from "@/components/account-picker";
import { useTranslation } from "@/hooks/useTranslation";
import { workspaceRequest } from "@/lib/workspace";
import {
  workspacePublishTargetsSchema, workspacePublishInputSchema, workspacePublicationStatusSchema,
  type WorkspacePostFormat, type WorkspacePublicationStatus,
} from "@shared/workspace-posts";

export default function WorkspacePublishDialog({
  workspaceName, postId, baseUrl, token, format, imageUrls, videoUrl, caption, onClose, onPublish,
}: {
  workspaceName: string;
  postId: string;
  baseUrl: string;
  token: string;
  format: WorkspacePostFormat;
  imageUrls: readonly string[];
  videoUrl?: string | null;
  caption: string;
  onClose: () => void;
  onPublish: (status: WorkspacePublicationStatus) => void;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string[]>([]);
  const targets = useQuery({
    queryKey: [baseUrl, "publish-targets"],
    queryFn: async ({ signal }) => workspacePublishTargetsSchema.parse(
      await workspaceRequest(token, "GET", baseUrl + "/publish-targets", { signal }),
    ),
    gcTime: 0,
  });
  const publish = useMutation({
    retry: false,
    mutationFn: async (accountIds: string[]) => {
      const body = workspacePublishInputSchema.parse({ account_ids: accountIds });
      const response = await workspaceRequest<{ status: unknown }>(token, "POST", `${baseUrl}/${postId}/publish`, { body });
      return workspacePublicationStatusSchema.parse(response.status);
    },
    onSuccess: onPublish,
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const available = selected.filter(id => targets.data?.some(account => account.id === id));
    if (available.length && !publish.isPending) publish.mutate(available);
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !publish.isPending) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Publish now")}</DialogTitle>
          <DialogDescription>{workspaceName} · {t("Select the social accounts that should receive this post.")}</DialogDescription>
        </DialogHeader>
        <WorkspacePostMediaPreview imageUrls={imageUrls} videoUrl={videoUrl} />
        {format !== "story" && <p className="whitespace-pre-wrap break-words text-sm">{caption}</p>}
        {format === "story" && <p className="text-sm text-muted-foreground">{t("This is published as a story, without the caption.")}</p>}
        {format === "reel" && <p className="text-sm text-muted-foreground">{t("This is published as a reel.")}</p>}
        <form className="space-y-field" onSubmit={submit}>
          {targets.isPending && <LoadingState />}
          {targets.isError && (
            <div className="space-y-2">
              <p role="alert" className="text-sm text-destructive">{t(targets.error.message)}</p>
              <Button type="button" variant="outline" onClick={() => void targets.refetch()}>{t("Retry")}</Button>
            </div>
          )}
          {targets.data?.length === 0 && (
            <EmptyState compact icon={Share2} title={t("Connect a social account for this workspace to publish.")}
              action={<Button asChild variant="outline"><Link href="/settings?tab=social">{t("Social")}</Link></Button>} />
          )}
          {targets.data && (
            <AccountPicker accounts={targets.data} selected={selected} disabled={publish.isPending}
              isDisabled={account => (format === "story" && account.platform === "tiktok") || (!selected.includes(account.id) && selected.length >= 10)}
              onToggle={(id, checked) => setSelected(current => checked ? [...current, id] : current.filter(item => item !== id))} />
          )}
          {format !== "story" && targets.data?.some(account => account.platform === "tiktok" && selected.includes(account.id)) && (
            <p className="text-sm text-muted-foreground">{t("On TikTok this is published for everyone, with comments, duets and stitches allowed.")}</p>
          )}
          {format === "story" && targets.data?.some(account => account.platform === "tiktok") && (
            <p className="text-sm text-muted-foreground">{t("TikTok does not take stories. Use a feed post or a reel.")}</p>
          )}
          {publish.isError && <p role="alert" className="text-sm text-destructive">{t(publish.error.message)}{" "}
            {t("Check each social account before trying again to avoid duplicate posts.")}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={publish.isPending} onClick={onClose}>{t("Cancel")}</Button>
            <Button type="submit" disabled={!selected.length || publish.isPending || !targets.isSuccess}>{t("Publish now")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
