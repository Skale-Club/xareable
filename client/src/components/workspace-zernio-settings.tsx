import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { useAuth } from "@/lib/auth";
import { useTranslation } from "@/hooks/useTranslation";
import { queryClient } from "@/lib/queryClient";
import { workspaceRequest } from "@/lib/workspace";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { SocialAccountIdentity, SocialSettingsLayout, SocialSettingsSection } from "@/components/social-settings-layout";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  workspaceZernioAccountsSchema, workspaceZernioProfilesSchema, workspaceZernioSettingsSchema,
  type WorkspaceZernioProfile,
} from "@shared/workspace-zernio";
import { SOCIAL_PLATFORMS, SOCIAL_PLATFORM_NAMES, type SocialPlatform } from "@shared/social-platforms";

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
    mutationFn: async (platform: SocialPlatform) => z.object({ auth_url: z.string().url().startsWith("https://") })
      .parse(await workspaceRequest(accessToken, "POST", endpoint + "/connect", { body: { platform } })),
    onSuccess: data => window.location.assign(data.auth_url),
  });
  const busy = findProfiles.isPending || updateConnection.isPending || connectAccount.isPending;

  function resetKeyForm() {
    findProfiles.reset();
    updateConnection.reset();
    setApiKey("");
    setProfiles(undefined);
    setProfileId("");
    setFeedback("");
  }

  if (settings.isPending || settings.isError) {
    return (
      <div data-testid="workspace-zernio-settings">
        <SocialSettingsLayout>
          <SocialSettingsSection id="workspace-zernio-status-heading" title={t("Social publishing (Zernio)")}>
            {settings.isPending ? (
              <p role="status" className="text-sm text-muted-foreground">{t("Loading…")}</p>
            ) : (
              <div className="space-y-3">
                <p role="alert" className="text-sm text-destructive">{t(settings.error.message)}</p>
                <Button variant="outline" onClick={() => void settings.refetch()}>{t("Retry")}</Button>
              </div>
            )}
          </SocialSettingsSection>
        </SocialSettingsLayout>
      </div>
    );
  }

  const showKeyForm = settings.data.can_save && (!connected || editing);
  const choosingProfile = showKeyForm && Boolean(profiles?.length);
  const connectedAccounts = accounts.data?.profile_id === connected?.id ? accounts.data?.accounts ?? [] : [];

  return (
    <form data-testid="workspace-zernio-settings" onSubmit={event => {
      event.preventDefault();
      if (!showKeyForm || busy || !apiKey.trim()) return;
      setFeedback("");
      if (choosingProfile) {
        if (profileId) updateConnection.mutate(false);
        return;
      }
      findProfiles.mutate();
    }}>
      <SocialSettingsLayout>
        <SocialSettingsSection id="workspace-zernio-key-heading" title={t("API Key")}
          description={t("Social publishing (Zernio)")}
          badge={connected && <Badge variant="secondary">{t("Configured")}</Badge>}>
          <div className="space-y-3">
            {showKeyForm && (
              <>
                <div className="space-y-2">
                  <Label className="sr-only" htmlFor="workspace-zernio-key">{t("Zernio API Key")}</Label>
                  <Input id="workspace-zernio-key" type="password" autoComplete="off" spellCheck={false} autoFocus={editing}
                    value={apiKey} disabled={busy} required maxLength={512} onChange={event => {
                      resetKeyForm();
                      setApiKey(event.target.value);
                    }} />
                  <a className="inline-block text-sm text-foreground underline underline-offset-4 hover:text-muted-foreground"
                    href="https://zernio.com/dashboard/api-keys" target="_blank" rel="noreferrer">
                    {t("Create a Zernio API key")}
                  </a>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!choosingProfile && <Button type="submit" disabled={busy || !apiKey.trim()}>
                    {t(findProfiles.isPending ? "Loading…" : "Find Zernio profiles")}
                  </Button>}
                  {editing && <Button type="button" variant="outline" disabled={busy} onClick={() => {
                    resetKeyForm();
                    setEditing(false);
                  }}>{t("Cancel")}</Button>}
                </div>
                {findProfiles.error && <p role="alert" className="text-sm text-destructive">{t(findProfiles.error.message)}</p>}
              </>
            )}
            {connected && !showKeyForm && (
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" disabled={!settings.data.can_save || busy} onClick={() => {
                  resetKeyForm();
                  setEditing(true);
                }}>{t("Replace key")}</Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => {
                  setFeedback("");
                  updateConnection.mutate(true);
                }}>{t("Remove key")}</Button>
              </div>
            )}
            {!settings.data.can_save && (
              <p role="status" className="text-sm text-muted-foreground">{t("Zernio settings are temporarily unavailable.")}</p>
            )}
            {!showKeyForm && updateConnection.error && (
              <p role="alert" className="text-sm text-destructive">{t(updateConnection.error.message)}</p>
            )}
            {feedback && <p role="status" className="text-sm text-muted-foreground">{feedback}</p>}
          </div>
        </SocialSettingsSection>

        <SocialSettingsSection id="workspace-zernio-profile-heading" title={t("Zernio profile")}>
          {choosingProfile && profiles ? (
            <div className="space-y-3">
              <div className="space-y-2">
                <Label className="sr-only" htmlFor="workspace-zernio-profile">{t("Zernio profile")}</Label>
                <select id="workspace-zernio-profile" value={profileId} disabled={busy} required autoFocus
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onChange={event => setProfileId(event.target.value)}>
                  <option value="">{t("Choose a Zernio profile")}</option>
                  {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
                </select>
              </div>
              <Button type="submit" disabled={busy || !profileId}>{t(updateConnection.isPending ? "Loading…" : "Save key")}</Button>
              {updateConnection.error && <p role="alert" className="text-sm text-destructive">{t(updateConnection.error.message)}</p>}
            </div>
          ) : profiles?.length === 0 ? (
            <p role="status" className="text-sm text-muted-foreground">{t("Create a company profile in Zernio first.")}</p>
          ) : connected ? (
            <p className="break-words text-sm font-medium">{connected.name}</p>
          ) : (
            <p className="text-sm text-muted-foreground">{t("Validate the API key to choose a profile.")}</p>
          )}
        </SocialSettingsSection>

        <SocialSettingsSection id="workspace-zernio-accounts-heading" title={t("Connected accounts")}
          description={connected ? t("Connect the accounts you want to use for scheduling.") : undefined}>
          {connected ? (
            <div className="space-y-4">
              {accounts.isPending ? (
                <p role="status" className="text-sm text-muted-foreground">{t("Loading…")}</p>
              ) : accounts.isError ? (
                <p role="alert" className="text-sm text-destructive">{t(accounts.error.message)}</p>
              ) : connectedAccounts.length > 0 ? (
                <ul className="divide-y rounded-lg border px-3">
                  {connectedAccounts.map(account => (
                    <li key={account.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-3">
                      <SocialAccountIdentity platform={account.platform} name={account.name} username={account.username} />
                      <Badge variant={account.active ? "secondary" : "outline"}>{t(account.active ? "Active" : "Inactive")}</Badge>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted-foreground">{t("This Zernio profile has no connected accounts.")}</p>}
              <div className="flex flex-wrap gap-2">
                {SOCIAL_PLATFORMS.map(platform => (
                  <Button key={platform} type="button" variant="outline" disabled={busy} onClick={() => connectAccount.mutate(platform)}>
                    {t(`Connect ${SOCIAL_PLATFORM_NAMES[platform]}`)}
                  </Button>
                ))}
                <Button type="button" variant="ghost" disabled={accounts.isFetching} onClick={() => void accounts.refetch()}>
                  {t("Refresh accounts")}
                </Button>
              </div>
              {connectAccount.error && <p role="alert" className="text-sm text-destructive">{t(connectAccount.error.message)}</p>}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("Save a profile before connecting social accounts.")}</p>
          )}
        </SocialSettingsSection>
      </SocialSettingsLayout>
    </form>
  );
}
