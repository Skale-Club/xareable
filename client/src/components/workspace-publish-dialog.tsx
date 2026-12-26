import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { WorkspacePostMediaPreview } from "@/components/workspace-post-media";
import { useTranslation } from "@/hooks/useTranslation";
import { workspaceRequest } from "@/lib/workspace";
import {
  workspacePublishTargetsSchema, workspacePublishInputSchema, workspacePublicationStatusSchema,
  type WorkspacePostFormat, type WorkspacePublicationStatus,
} from "@shared/workspace-posts";
import { SOCIAL_PLATFORM_NAMES } from "@shared/social-platforms";

export default function WorkspacePublishDialog({
  workspaceName, postId, baseUrl, token, format, imageUrls, videoUrl, onClose, onPublish,
}: {
  workspaceName: string;
  postId: string;
  baseUrl: string;
  token: string;
  format: WorkspacePostFormat;
  imageUrls: readonly string[];
  videoUrl?: string | null;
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
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("Publish now")}</DialogTitle>
          <DialogDescription>{workspaceName} · {t("Select the social accounts that should receive this post.")}</DialogDescription>
        </DialogHeader>
        {(imageUrls.length > 1 || format !== "feed") && <WorkspacePostMediaPreview imageUrls={imageUrls} videoUrl={videoUrl} />}
        {format === "story" && <p className="text-sm text-muted-foreground">{t("This is published as a story, without the caption.")}</p>}
        {format === "reel" && <p className="text-sm text-muted-foreground">{t("This is published as a reel.")}</p>}
        <form className="space-y-4" onSubmit={submit}>
          {targets.isPending && <p role="status">{t("Loading…")}</p>}
          {targets.isError && (
            <div className="space-y-2">
              <p role="alert" className="text-sm text-destructive">{t(targets.error.message)}</p>
              <Button type="button" variant="outline" onClick={() => void targets.refetch()}>{t("Retry")}</Button>
            </div>
          )}
          {targets.data?.length === 0 && (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">{t("Connect a social account for this workspace to publish.")}</p>
              <Button asChild variant="outline"><Link href="/settings?tab=social">{t("Social")}</Link></Button>
            </div>
          )}
          <div className="max-h-56 space-y-3 overflow-auto">
            {targets.data?.map((account, index) => {
              const id = `workspace-publish-target-${index}`;
              const checked = selected.includes(account.id);
              const unsupported = format === "story" && account.platform === "tiktok";
              return (
                <div className="flex items-center gap-3" key={account.id}>
                  <Checkbox id={id} checked={checked} disabled={unsupported || publish.isPending || (!checked && selected.length >= 10)}
                    onCheckedChange={value => setSelected(current =>
                      value === true ? [...current, account.id] : current.filter(item => item !== account.id))} />
                  <Label htmlFor={id}>{account.name} · {SOCIAL_PLATFORM_NAMES[account.platform]}</Label>
                </div>
              );
            })}
          </div>
          {format !== "story" && targets.data?.some(account => account.platform === "tiktok" && selected.includes(account.id)) && (
            <p className="text-sm text-muted-foreground">{t("On TikTok this is published for everyone, with comments, duets and stitches allowed.")}</p>
          )}
          {format === "story" && targets.data?.some(account => account.platform === "tiktok") && (
            <p className="text-sm text-muted-foreground">{t("TikTok does not take stories. Use a feed post or a reel.")}</p>
          )}
          {publish.isError && <p role="alert" className="text-sm text-destructive">{t(publish.error.message)}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={publish.isPending} onClick={onClose}>{t("Cancel")}</Button>
            <Button type="submit" disabled={!selected.length || publish.isPending || !targets.isSuccess}>{t("Publish now")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
