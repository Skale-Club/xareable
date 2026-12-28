import { MediaDropzone } from "@/components/ui/media-dropzone";
import { SettingsPanel, SettingsSection } from "@/components/ui/settings-panel";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { useTranslation } from "@/hooks/useTranslation";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { IMAGE_ACCEPT, uploadViaPresign } from "@/lib/upload";
import { useWorkspace, workspaceRequest, type WorkspaceSummary } from "@/lib/workspace";
import { workspaceLogoSchema } from "@shared/workspace-settings";

export function WorkspaceLogoSettings({ workspace, canEdit }: { workspace: WorkspaceSummary; canEdit: boolean }) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const { reloadWorkspaces } = useWorkspace();
  const [feedback, setFeedback] = useState("");
  const save = useMutation({
    mutationFn: async (selection: File | null) => {
      const logoUrl = selection ? await uploadViaPresign({ kind: "workspace-logo", workspaceId: workspace.id, file: selection }) : null;
      return workspaceLogoSchema.parse(await workspaceRequest(
        session?.access_token ?? "", "PUT", `/api/workspaces/${workspace.id}/settings/logo`,
        { body: { logo_url: logoUrl } },
      ));
    },
    onSuccess: async () => {
      await reloadWorkspaces();
      setFeedback(t("Workspace settings saved."));
    },
  });
  const logoUrl = save.data ? save.data.logo_url : workspace.logo_url;
  useUnsavedChanges(save.isPending);
  return (
    <SettingsPanel>
      <SettingsSection id="workspace-logo-heading" title={t("Logo")} description={t("Your logo used in AI-generated posts")}>
        {canEdit ? (
          <MediaDropzone className="max-w-md" label={t("Upload logo")} hint={t("PNG, JPG, WEBP or GIF up to 5MB")} testId="workspace-logo"
            accept={IMAGE_ACCEPT} previewUrl={logoUrl} pending={save.isPending}
            onFiles={([file]) => { setFeedback(""); save.mutate(file); }} onRemove={() => { setFeedback(""); save.mutate(null); }} />
        ) : logoUrl ? (
          <img src={logoUrl} alt={workspace.name} referrerPolicy="no-referrer" className="h-28 max-w-full rounded-xl border bg-muted/40 object-contain p-2" />
        ) : <p className="text-sm text-muted-foreground">{t("This workspace has no logo yet.")}</p>}
        {save.isError && <p role="alert" className="text-sm text-destructive">{t(save.error.message)}</p>}
        {feedback && <p role="status" className="text-sm text-muted-foreground">{feedback}</p>}
      </SettingsSection>
    </SettingsPanel>
  );
}
