import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/lib/auth";
import { useTranslation } from "@/hooks/useTranslation";
import { uploadViaPresign } from "@/lib/upload";
import { useWorkspace, workspaceRequest, type WorkspaceSummary } from "@/lib/workspace";
import { workspaceLogoSchema } from "@shared/workspace-settings";

export function WorkspaceLogoSettings({ workspace, canEdit }: { workspace: WorkspaceSummary; canEdit: boolean }) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const { reloadWorkspaces } = useWorkspace();
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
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
      setFile(undefined);
      if (fileInput.current) fileInput.current.value = "";
      await reloadWorkspaces();
      setFeedback(t("Workspace settings saved."));
    },
  });
  const logoUrl = save.data ? save.data.logo_url : workspace.logo_url;
  return (
    <Card>
      <CardHeader><CardTitle>{t("Logo")}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {logoUrl ? (
          <img src={logoUrl} alt={workspace.name} referrerPolicy="no-referrer"
            className="h-28 max-w-full rounded-lg border bg-muted/30 p-2 object-contain" />
        ) : <p className="text-sm text-muted-foreground">{t("This workspace has no logo yet.")}</p>}
        {canEdit && (
          <form className="space-y-4" onSubmit={event => {
            event.preventDefault();
            if (file && !save.isPending) save.mutate(file);
          }}>
            <div className="space-y-2">
              <Label htmlFor="workspace-logo-file">{t("Upload logo")}</Label>
              <Input ref={fileInput} id="workspace-logo-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif"
                disabled={save.isPending} onChange={event => {
                  setFile(event.target.files?.[0]);
                  setFeedback("");
                }} />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={!file || save.isPending}>{t("Save logo")}</Button>
              {logoUrl && <Button type="button" variant="outline" disabled={save.isPending} onClick={() => {
                setFeedback("");
                save.mutate(null);
              }}>{t("Remove logo")}</Button>}
            </div>
          </form>
        )}
        {save.isError && <p role="alert" className="text-sm text-destructive">{t(save.error.message)}</p>}
        {feedback && <p role="status" className="text-sm text-muted-foreground">{feedback}</p>}
      </CardContent>
    </Card>
  );
}
