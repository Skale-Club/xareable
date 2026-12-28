import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { WorkspacePostMediaPreview } from "@/components/workspace-post-media";
import { useTranslation } from "@/hooks/useTranslation";

/** Both Autopilots review the full post before sending an approval. */
export function ApprovalDialog({ itemId, title, schedule, imageUrls, videoUrl, caption, busy, error, onClose, onApprove, onReject }: {
  itemId: string; title: string; schedule: string; imageUrls: readonly string[]; videoUrl?: string | null; caption?: string | null;
  busy: boolean; error?: string; onClose: () => void; onApprove?: () => void; onReject?: () => void;
}) {
  const { t } = useTranslation();
  const hasMedia = Boolean(videoUrl || imageUrls.length);
  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle className="break-words pr-6">{title}</DialogTitle>
          <DialogDescription className="break-words">{schedule}</DialogDescription>
        </DialogHeader>
        {hasMedia ? <WorkspacePostMediaPreview key={videoUrl || imageUrls.join("|")} imageUrls={imageUrls} videoUrl={videoUrl} />
          : <Alert variant="warning">{t("Unavailable")}</Alert>}
        <p className="whitespace-pre-wrap break-words text-sm">{caption || t("No caption yet")}</p>
        {error && <Alert variant="destructive">{t(error)}</Alert>}
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>{t("Close")}</Button>
          {onReject && <Button variant="outline" disabled={busy} onClick={onReject}>{t("Reject")}</Button>}
          {onApprove && <Button disabled={busy || !hasMedia} onClick={onApprove} data-testid={`button-approve-${itemId}`}>{t("Approve")}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
