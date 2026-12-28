import { Badge } from "@/components/ui/badge";
import { useTranslation } from "@/hooks/useTranslation";
import { cn } from "@/lib/utils";
import type { WorkspacePublicationStatus } from "@shared/workspace-posts";

export const publicationLabels: Record<WorkspacePublicationStatus, string> = {
  sending: "Sending to Zernio",
  submitted: "Awaiting Zernio confirmation",
  published: "Published",
  partial: "Partially published",
  failed: "Publication failed",
  unknown: "Publication unconfirmed",
};

const tones: Record<WorkspacePublicationStatus, string> = {
  sending: "text-warning", submitted: "text-warning", unknown: "text-warning", partial: "text-warning",
  published: "text-success", failed: "text-destructive",
};

/** Where a company post stands, on top of its picture. No status means it is still a draft. */
export function PublicationBadge({ status }: { status?: WorkspacePublicationStatus | null }) {
  const { t } = useTranslation();
  return <Badge variant="overlay" className={cn(status && tones[status])}>{t(status ? publicationLabels[status] : "Draft")}</Badge>;
}
