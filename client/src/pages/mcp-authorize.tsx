import { XMark } from "@/components/x-mark";
import { FormField } from "@/components/ui/form-field";
import { LoadingState } from "@/components/ui/spinner";
import { CheckField } from "@/components/ui/check-field";
import { OptionSelect } from "@/components/ui/option-select";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <Card className="w-full max-w-md space-y-field p-6 sm:p-8">
          <XMark className="size-9" />
          <h1 className="section-title text-xl">{t("Connect to Xareable")}</h1>
          {!valid || consent.isError ? (
            <p role="alert" className="text-sm text-muted-foreground">{t("This connection request is unavailable. Start the connection again from your MCP client.")}</p>
          ) : loading || (token && consent.isPending) ? (
            <LoadingState />
          ) : !token ? (
            <Button onClick={() => openDialog("signin", `/mcp/authorize?request=${request}`)}>{t("Sign in to continue")}</Button>
          ) : consent.data ? (
            <>
              <div className="space-y-1 break-words">
                <p className="font-medium">{consent.data.client_name}</p>
                <p className="text-sm text-muted-foreground">{consent.data.redirect_origin}</p>
                <p className="text-sm text-muted-foreground">{user?.email}</p>
              </div>
              {consent.data.workspaces.length ? (
                <form className="space-y-field" onSubmit={event => {
                  event.preventDefault();
                  if (workspace) submit.mutate({ decision: "approve", workspace_id: workspace.id,
                    can_write: workspace.can_write && allowWriting, can_publish: workspace.can_publish && allowPublishing });
                }}>
                  <FormField label={t("Company workspace")} htmlFor="mcp-workspace" hint={t("This connection can read posts and drafts in the selected workspace.")}>
                    <OptionSelect id="mcp-workspace" value={selection} placeholder={t("Select a workspace")}
                      onChange={value => { setSelection(value); setAllowWriting(false); setAllowPublishing(false); }}
                      options={consent.data.workspaces.map(item => ({ value: item.id, label: item.name }))} />
                  </FormField>
                  {(workspace?.can_write || workspace?.can_publish) && <div className="space-y-2">
                  {workspace?.can_write && <CheckField checked={allowWriting} onChange={setAllowWriting} label={t("Also allow uploads and draft changes")} />}
                  {workspace?.can_publish && <CheckField checked={allowPublishing} onChange={setAllowPublishing}
                    label={t("Also allow publishing to the connected social accounts")} />}
                  </div>}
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
      </Card>
    </main>
  );
}
