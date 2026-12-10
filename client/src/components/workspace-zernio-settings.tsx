import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { useAuth } from "@/lib/auth";
import { useTranslation } from "@/hooks/useTranslation";
import { queryClient } from "@/lib/queryClient";
import { workspaceRequest } from "@/lib/workspace";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  workspaceZernioAccountsSchema, workspaceZernioProfilesSchema, workspaceZernioSettingsSchema,
  type WorkspaceZernioProfile,
} from "@shared/workspace-zernio";

export function WorkspaceZernioSettings({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const { user, session } = useAuth();
  const accessToken = session?.access_token ?? "";
  const endpoint = `/api/workspaces/${workspaceId}/zernio`;
  const queryKey = [endpoint, user?.id] as const;
  const [apiKey, setApiKey] = useState("");
  const [profiles, setProfiles] = useState<WorkspaceZernioProfile[]>();
  const [profileId, setProfileId] = useState("");
  const [editing, setEditing] = useState(false);
  const [feedback, setFeedback] = useState("");

  const settings = useQuery({
    queryKey,
    enabled: Boolean(accessToken),
    staleTime: 0,
    queryFn: async ({ signal }) => workspaceZernioSettingsSchema.parse(await workspaceRequest(
      accessToken, "GET", endpoint, { signal },
    )),
  });
  const connected = settings.data?.profile;
  const accounts = useQuery({
    queryKey: [...queryKey, "accounts", connected?.id],
    enabled: Boolean(accessToken && connected),
    staleTime: 0,
    queryFn: async ({ signal }) => workspaceZernioAccountsSchema.parse(await workspaceRequest(
      accessToken, "GET", endpoint + "/accounts", { signal },
    )),
  });
  const findProfiles = useMutation({
    gcTime: 0,
    mutationFn: async () => workspaceZernioProfilesSchema.parse(await workspaceRequest(
      accessToken, "POST", endpoint + "/profiles", { body: { api_key: apiKey.trim() } },
    )),
    onSuccess: ({ profiles: available }) => {
      setProfiles(available);
      setProfileId(available.length === 1 ? available[0].id : "");
    },
  });
  const updateConnection = useMutation({
    gcTime: 0,
    mutationFn: async (remove: boolean) => workspaceZernioSettingsSchema.parse(await workspaceRequest(
      accessToken, remove ? "DELETE" : "PUT", endpoint, {
        ...(remove ? {} : { body: { api_key: apiKey.trim(), profile_id: profileId } }),
      },
    )),
    onSuccess: async (data, removed) => {
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, data);
      void queryClient.invalidateQueries({ queryKey: [...queryKey, "accounts"] });
      setApiKey("");
      setProfiles(undefined);
      setProfileId("");
      setEditing(false);
      setFeedback(t(removed ? "Zernio key removed" : "Zernio key validated"));
    },
  });
  const connectAccount = useMutation({
    mutationFn: async (platform: "instagram" | "facebook") => z.object({ auth_url: z.string().url().startsWith("https://") })
      .parse(await workspaceRequest(accessToken, "POST", endpoint + "/connect", { body: { platform } })),
    onSuccess: data => window.location.assign(data.auth_url),
  });
  const busy = findProfiles.isPending || updateConnection.isPending || connectAccount.isPending;
  const failure = updateConnection.error ?? findProfiles.error ?? connectAccount.error;

  return (
    <div className="space-y-6">
      <Card data-testid="workspace-zernio-settings">
        <CardHeader><CardTitle>{t("Social publishing (Zernio)")}</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {settings.isPending ? (
            <p role="status" className="text-sm text-muted-foreground">{t("Loading…")}</p>
          ) : settings.isError ? (
            <>
              <p role="alert" className="text-sm text-destructive">{t(settings.error.message)}</p>
              <Button variant="outline" onClick={() => void settings.refetch()}>{t("Retry")}</Button>
            </>
          ) : (
            <>
              {connected && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm text-muted-foreground">{t("Zernio profile")}</p>
                    <p className="font-medium">{connected.name}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {!editing && <Button variant="outline" disabled={!settings.data.can_save || busy} onClick={() => {
                      updateConnection.reset();
                      setFeedback("");
                      setEditing(true);
                    }}>{t("Replace key")}</Button>}
                    <Button variant="outline" disabled={busy} onClick={() => {
                      setFeedback("");
                      updateConnection.mutate(true);
                    }}>{t("Remove key")}</Button>
                  </div>
                </div>
              )}
              {!settings.data.can_save ? (
                <p role="status" className="text-sm text-muted-foreground">{t("Zernio settings are temporarily unavailable.")}</p>
              ) : (!connected || editing) && (
                <form className="space-y-4" onSubmit={event => {
                  event.preventDefault();
                  if (busy || !apiKey.trim()) return;
                  setFeedback("");
                  if (profiles && profileId) updateConnection.mutate(false);
                  else findProfiles.mutate();
                }}>
                  <div className="space-y-2">
                    <Label htmlFor="workspace-zernio-key">{t("Zernio API Key")}</Label>
                    <Input id="workspace-zernio-key" type="password" autoComplete="off" spellCheck={false}
                      value={apiKey} disabled={busy} required maxLength={512} onChange={event => {
                        findProfiles.reset();
                        updateConnection.reset();
                        setApiKey(event.target.value);
                        setProfiles(undefined);
                        setProfileId("");
                        setFeedback("");
                      }} />
                    <a className="text-sm text-primary underline-offset-4 hover:underline"
                      href="https://zernio.com/dashboard/api-keys" target="_blank" rel="noreferrer">
                      {t("Create a Zernio API key")}
                    </a>
                  </div>
                  {profiles && (profiles.length ? (
                    <div className="space-y-2">
                      <Label htmlFor="workspace-zernio-profile">{t("Zernio profile")}</Label>
                      <select id="workspace-zernio-profile" value={profileId} disabled={busy} required
                        className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                        onChange={event => setProfileId(event.target.value)}>
                        <option value="">{t("Choose a Zernio profile")}</option>
                        {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
                      </select>
                    </div>
                  ) : <p role="status" className="text-sm text-muted-foreground">{t("Create a company profile in Zernio first.")}</p>)}
                  <Button type="submit" disabled={busy || !apiKey.trim() || Boolean(profiles?.length && !profileId)}>
                    {t(profiles?.length ? "Save key" : "Find Zernio profiles")}
                  </Button>
                </form>
              )}
            </>
          )}
          {failure && <p role="alert" className="text-sm text-destructive">{t(failure.message)}</p>}
          {feedback && <p role="status" className="text-sm text-muted-foreground">{feedback}</p>}
        </CardContent>
      </Card>
      {connected && (
        <Card>
          <CardHeader><CardTitle>{t("Connected accounts")}</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {accounts.isPending ? (
              <p role="status" className="text-sm text-muted-foreground">{t("Loading…")}</p>
            ) : accounts.isError ? (
              <p role="alert" className="text-sm text-destructive">{t(accounts.error.message)}</p>
            ) : accounts.data.profile_id === connected.id && accounts.data.accounts.length > 0 ? (
              <ul className="divide-y">
                {accounts.data.accounts.map(account => (
                  <li key={account.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                    <span>{account.name}</span>
                    <span className="capitalize text-muted-foreground">{account.platform} · {t(account.active ? "Active" : "Inactive")}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted-foreground">{t("This Zernio profile has no connected accounts.")}</p>}
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={() => connectAccount.mutate("instagram")}>{t("Connect Instagram")}</Button>
              <Button variant="outline" disabled={busy} onClick={() => connectAccount.mutate("facebook")}>{t("Connect Facebook")}</Button>
              <Button variant="outline" disabled={accounts.isFetching} onClick={() => void accounts.refetch()}>
                {t("Refresh accounts")}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
