import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useAuth } from "@/lib/auth";
import { workspaceRequest } from "@/lib/workspace";
import { useTranslation } from "@/hooks/useTranslation";
import { useToast } from "@/hooks/use-toast";

type Connection = { id: string; label: string; type: "key" | "oauth"; can_write: boolean; can_publish: boolean; expires_at: string | null };

export function WorkspaceMcpSettings({ workspaceId, canWrite, canPublish }: { workspaceId: string; canWrite: boolean; canPublish: boolean }) {
  const { t } = useTranslation();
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

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast({ title: t("Copied") });
    } catch {
      toast({ title: t("Select the text to copy it manually."), variant: "destructive" });
    }
  }

  return (
    <Card>
      <CardHeader><CardTitle>{t("MCP connections")}</CardTitle></CardHeader>
      <CardContent className="space-y-6">
        {connections.isPending && <p role="status" className="text-sm">{t("Loading…")}</p>}
        {connections.isError && <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive">{t("Could not load MCP connections.")}</p>
          <Button variant="outline" onClick={() => void connections.refetch()}>{t("Retry")}</Button>
        </div>}
        {connections.data && <>
          <div className="space-y-2">
            <Label htmlFor="mcp-url">{t("MCP server URL")}</Label>
            <p className="text-sm text-muted-foreground">{t("Use this URL to connect Claude or Codex with OAuth.")}</p>
            <div className="flex gap-2">
              <Input id="mcp-url" value={connections.data.resource} readOnly />
              <Button variant="outline" onClick={() => void copy(connections.data.resource)}>{t("Copy")}</Button>
            </div>
          </div>
          <form className="space-y-3 border-t pt-5" onSubmit={event => { event.preventDefault(); if (label.trim()) create.mutate(); }}>
            <div className="space-y-2">
              <Label htmlFor="mcp-key-label">{t("Key name")}</Label>
              <Input id="mcp-key-label" value={label} required maxLength={100} onChange={event => setLabel(event.target.value)} />
            </div>
            <p className="text-sm text-muted-foreground">{t("Use a key for Hermes or another service with bearer authentication. It works until you revoke it.")}</p>
            {canWrite && <label className="flex items-start gap-2 text-sm">
              <input className="mt-0.5" type="checkbox" checked={write} onChange={event => setWrite(event.target.checked)} />
              {t("Also allow uploads and draft changes")}
            </label>}
            {canPublish && <label className="flex items-start gap-2 text-sm">
              <input className="mt-0.5" type="checkbox" checked={publish} onChange={event => setPublish(event.target.checked)} />
              {t("Also allow publishing to the connected social accounts")}
            </label>}
            <Button type="submit" disabled={create.isPending || Boolean(newKey)}>{t("Create key")}</Button>
          </form>
          {newKey && <div className="space-y-2 rounded-lg border p-3" role="status">
            <Label htmlFor="mcp-new-key">{t("Copy this key now. It is displayed only once.")}</Label>
            <Input id="mcp-new-key" value={newKey} readOnly autoComplete="off" spellCheck={false} />
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => void copy(newKey)}>{t("Copy key")}</Button>
              <Button variant="ghost" onClick={() => setNewKey(undefined)}>{t("Hide key")}</Button>
            </div>
          </div>}
          <div className="space-y-3 border-t pt-5">
            <h2 className="text-sm font-semibold">{t("Your active connections")}</h2>
            {!connections.data.connections.length ? <p className="text-sm text-muted-foreground">{t("No MCP connections yet.")}</p> : (
              <ul className="divide-y">{connections.data.connections.map(item => <li className="flex items-center justify-between gap-3 py-3" key={item.id}>
                <div className="min-w-0 break-words">
                  <p className="font-medium">{item.label}</p>
                  <p className="text-sm text-muted-foreground">{item.type === "oauth" ? "OAuth" : t("Access key")} · {permissions(item)} · {item.expires_at ? `${t("Expires")} ${new Date(item.expires_at).toLocaleDateString()}` : t("Does not expire")}</p>
                </div>
                <Button variant="outline" onClick={() => setRevoke(item)}>{t("Revoke")}</Button>
              </li>)}</ul>
            )}
          </div>
        </>}
      </CardContent>
      <AlertDialog open={Boolean(revoke)} onOpenChange={open => { if (!open && !remove.isPending) setRevoke(undefined); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Revoke MCP connection?")}</AlertDialogTitle>
            <AlertDialogDescription>{revoke?.label} · {t("Access to this workspace ends immediately.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction disabled={remove.isPending} onClick={event => { event.preventDefault(); if (revoke) remove.mutate(revoke.id); }}>{t("Revoke")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
