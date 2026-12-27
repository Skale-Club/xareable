import { FormField } from "@/components/ui/form-field";
import { Spinner, LoadingState } from "@/components/ui/spinner";
import { Alert } from "@/components/ui/alert";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { CheckField } from "@/components/ui/check-field";
import { CopyField } from "@/components/ui/copy-field";
import { SettingsPanel, SettingsSection, SettingsActions } from "@/components/ui/settings-panel";
import { useState } from "react";
import { CircleAlert } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/lib/auth";
import { workspaceRequest } from "@/lib/workspace";
import { useTranslation } from "@/hooks/useTranslation";
import { useToast } from "@/hooks/use-toast";

type Connection = { id: string; label: string; type: "key" | "oauth"; can_write: boolean; can_publish: boolean; expires_at: string | null };

export function WorkspaceMcpSettings({ workspaceId, canWrite, canPublish }: { workspaceId: string; canWrite: boolean; canPublish: boolean }) {
  const { t, language } = useTranslation();
  const { toast } = useToast();
  const { user, session } = useAuth();
  const token = session?.access_token ?? "";
  const queryClient = useQueryClient();
  const [label, setLabel] = useState("Hermes");
  const [write, setWrite] = useState(false);
  const [publish, setPublish] = useState(false);
  const [newKey, setNewKey] = useState<string>();
  const [revoke, setRevoke] = useState<Connection>();
  const url = `/api/mcp/connections/${workspaceId}`;
  const queryKey = [url, user?.id] as const;
  const connections = useQuery({
    queryKey, enabled: Boolean(token), retry: false,
    queryFn: ({ signal }) => workspaceRequest<{ resource: string; connections: Connection[] }>(token, "GET", url, { signal }),
  });
  const create = useMutation({
    mutationFn: () => workspaceRequest<{ key: string }>(token, "POST", `${url}/key`, { body: {
      label, can_write: canWrite && write, can_publish: canPublish && publish,
    } }),
    onSuccess: ({ key }) => { setNewKey(key); void queryClient.invalidateQueries({ queryKey }); },
    onError: () => toast({ title: t("Could not create the MCP key."), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => workspaceRequest<void>(token, "DELETE", `${url}/${id}`),
    onSuccess: () => { setRevoke(undefined); setNewKey(undefined); void queryClient.invalidateQueries({ queryKey }); },
    onError: () => toast({ title: t("Could not revoke the MCP connection."), variant: "destructive" }),
  });

  function permissions(item: Connection) {
    const allowed = [item.can_write && canWrite && t("Read and edit drafts"), item.can_publish && canPublish && t("Can publish")];
    return allowed.filter(Boolean).join(" · ") || t("Read only");
  }

  if (connections.isPending) return <LoadingState />;
  if (connections.isError) {
    return <EmptyState icon={CircleAlert} title={<span role="alert">{t("Could not load MCP connections.")}</span>}
      action={<Button variant="outline" onClick={() => void connections.refetch()}>{t("Retry")}</Button>} />;
  }

  return (
    <>
      <SettingsPanel>
        <SettingsSection id="mcp-url-heading" title={t("MCP server URL")} description={t("Use this URL to connect Claude or Codex with OAuth.")}>
          <CopyField id="mcp-url" label={t("MCP server URL")} value={connections.data.resource} />
        </SettingsSection>
        <SettingsSection id="mcp-key-heading" title={t("Access key")} onSubmit={() => { if (label.trim()) create.mutate(); }}
          description={t("Use a key for Hermes or another service with bearer authentication. It works until you revoke it.")}>
          {newKey ? (
            <Alert role="status" className="space-y-3 text-foreground">
              <Label htmlFor="mcp-new-key">{t("Copy this key now. It is displayed only once.")}</Label>
              <CopyField id="mcp-new-key" value={newKey} />
              <Button type="button" variant="ghost" size="sm" onClick={() => setNewKey(undefined)}>{t("Hide key")}</Button>
            </Alert>
          ) : <>
            <FormField label={t("Key name")} htmlFor="mcp-key-label">
              <Input id="mcp-key-label" value={label} required maxLength={100} onChange={event => setLabel(event.target.value)} />
            </FormField>
            {(canWrite || canPublish) && <div className="space-y-2">
              {canWrite && <CheckField checked={write} onChange={setWrite} label={t("Also allow uploads and draft changes")} />}
              {canPublish && <CheckField checked={publish} onChange={setPublish} label={t("Also allow publishing to the connected social accounts")} />}
            </div>}
            <SettingsActions><Button type="submit" disabled={create.isPending}>{create.isPending && <Spinner />}{t("Create key")}</Button></SettingsActions>
          </>}
        </SettingsSection>
        <SettingsSection id="mcp-connections-heading" title={t("Your active connections")}>
          {!connections.data.connections.length ? <p className="text-sm text-muted-foreground">{t("No MCP connections yet.")}</p> : (
            <ul className="divide-y divide-card-border rounded-xl border">
              {connections.data.connections.map(item => (
                <li className="flex items-center justify-between gap-3 px-4 py-3" key={item.id}>
                  <div className="min-w-0 break-words text-sm">
                    <p className="font-medium">{item.label}</p>
                    <p className="text-muted-foreground">{item.type === "oauth" ? "OAuth" : t("Access key")} · {permissions(item)} · {item.expires_at ? `${t("Expires")} ${new Date(item.expires_at).toLocaleDateString(language)}` : t("Does not expire")}</p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => setRevoke(item)}>{t("Revoke")}</Button>
                </li>
              ))}
            </ul>
          )}
        </SettingsSection>
      </SettingsPanel>
      <ConfirmDialog open={Boolean(revoke)} onClose={() => setRevoke(undefined)} pending={remove.isPending} destructive
        title={t("Revoke MCP connection?")} description={`${revoke?.label} · ${t("Access to this workspace ends immediately.")}`}
        confirmLabel={t("Revoke")} onConfirm={() => revoke && remove.mutate(revoke.id)} />
    </>
  );
}
