import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { useTranslation } from "@/hooks/useTranslation";
import { useAuth } from "@/lib/auth";
import { useAuthDialog } from "@/lib/auth-dialog";
import { workspaceRequest } from "@/lib/workspace";

type Consent = {
  client_name: string;
  redirect_origin: string;
  workspaces: { id: string; name: string; can_write: boolean; can_publish: boolean }[];
};

export default function McpAuthorizePage() {
  const { t } = useTranslation();
  const { session, user, loading } = useAuth();
  const { openDialog } = useAuthDialog();
  const request = new URLSearchParams(window.location.search).get("request") ?? "";
  const valid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(request);
  const url = `/api/mcp/oauth/consent/${request}`;
  const token = session?.access_token ?? "";
  const [selection, setSelection] = useState("");
  const [allowWriting, setAllowWriting] = useState(false);
  const [allowPublishing, setAllowPublishing] = useState(false);
  const consent = useQuery({
    queryKey: ["mcp-consent", user?.id, request],
    enabled: Boolean(token && valid), retry: false,
    queryFn: ({ signal }) => workspaceRequest<Consent>(token, "GET", url, { signal }),
  });
  const workspace = consent.data?.workspaces.find(item => item.id === selection);
  const submit = useMutation({
    mutationFn: (body: { decision: "approve"; workspace_id: string; can_write: boolean; can_publish: boolean } | { decision: "deny" }) =>
      workspaceRequest<{ redirect_url: string }>(token, "POST", url, { body }),
    onSuccess: ({ redirect_url }) => { window.location.replace(redirect_url); },
  });

  return (
    <main className="mx-auto flex min-h-dvh max-w-lg items-center px-4 py-10">
      <Card className="w-full">
        <CardHeader><CardTitle>{t("Connect to Xareable")}</CardTitle></CardHeader>
        <CardContent className="space-y-5">
          {!valid || consent.isError ? (
            <p role="alert">{t("This connection request is unavailable. Start the connection again from your MCP client.")}</p>
          ) : loading || (token && consent.isPending) ? (
            <p role="status">{t("Loading…")}</p>
          ) : !token ? (
            <Button onClick={() => openDialog("signin", `/mcp/authorize?request=${request}`)}>{t("Sign in to continue")}</Button>
          ) : consent.data ? (
            <>
              <div className="space-y-1 break-words">
                <p><strong>{consent.data.client_name}</strong></p>
                <p className="text-sm text-muted-foreground">{consent.data.redirect_origin}</p>
                <p className="text-sm text-muted-foreground">{user?.email}</p>
              </div>
              {consent.data.workspaces.length ? (
                <form className="space-y-4" onSubmit={event => {
                  event.preventDefault();
                  if (workspace) submit.mutate({ decision: "approve", workspace_id: workspace.id,
                    can_write: workspace.can_write && allowWriting, can_publish: workspace.can_publish && allowPublishing });
                }}>
                  <div className="space-y-2">
                    <Label htmlFor="mcp-workspace">{t("Company workspace")}</Label>
                    <select id="mcp-workspace" className="w-full rounded-md border bg-background p-2" value={selection}
                      onChange={event => { setSelection(event.target.value); setAllowWriting(false); setAllowPublishing(false); }} required>
                      <option value="">{t("Select a workspace")}</option>
                      {consent.data.workspaces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                  </div>
                  <p className="text-sm">{t("This connection can read posts and drafts in the selected workspace.")}</p>
                  {workspace?.can_write && <label className="flex items-start gap-2 text-sm">
                    <input className="mt-0.5" type="checkbox" checked={allowWriting} onChange={event => setAllowWriting(event.target.checked)} />
                    {t("Also allow uploads and draft changes")}
                  </label>}
                  {workspace?.can_publish && <label className="flex items-start gap-2 text-sm">
                    <input className="mt-0.5" type="checkbox" checked={allowPublishing} onChange={event => setAllowPublishing(event.target.checked)} />
                    {t("Also allow publishing to the connected social accounts")}
                  </label>}
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" disabled={!workspace || submit.isPending}>{t("Allow connection")}</Button>
                    <Button type="button" variant="outline" disabled={submit.isPending} onClick={() => submit.mutate({ decision: "deny" })}>{t("Deny")}</Button>
                  </div>
                </form>
              ) : (
                <div className="space-y-3">
                  <p>{t("Your account has no company workspace to connect.")}</p>
                  <Button variant="outline" disabled={submit.isPending} onClick={() => submit.mutate({ decision: "deny" })}>{t("Deny")}</Button>
                </div>
              )}
              {submit.isError && <p role="alert" className="text-sm text-destructive">{t("Could not complete the connection request. Try again or restart it from your MCP client.")}</p>}
            </>
          ) : null}
        </CardContent>
      </Card>
    </main>
  );
}
