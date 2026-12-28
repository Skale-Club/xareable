import { FormField } from "@/components/ui/form-field";
import { Spinner, LoadingState } from "@/components/ui/spinner";
import { EmptyState } from "@/components/ui/empty-state";
import { OptionSelect } from "@/components/ui/option-select";
import { SaveButton } from "@/components/ui/save-button";
import { SettingsPanel, SettingsSection, SettingsActions } from "@/components/ui/settings-panel";
import { useState } from "react";
import { CircleAlert } from "lucide-react";
import { ZernioKeyLink, SocialAccountList, ConnectAccountButtons } from "@/components/social-account";
import { useMutation, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { useAuth } from "@/lib/auth";
import { useTranslation } from "@/hooks/useTranslation";
import { queryClient } from "@/lib/queryClient";
import { workspaceRequest } from "@/lib/workspace";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  workspaceZernioAccountsSchema, workspaceZernioProfilesSchema, workspaceZernioSettingsSchema,
  type WorkspaceZernioProfile,
} from "@shared/workspace-zernio";
import { type SocialPlatform } from "@shared/social-platforms";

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

  if (settings.isPending) return <LoadingState />;
  if (settings.isError) {
    return <EmptyState icon={CircleAlert} title={<span role="alert">{t(settings.error.message)}</span>}
      action={<Button variant="outline" onClick={() => void settings.refetch()}>{t("Retry")}</Button>} />;
  }

  const showKeyForm = settings.data.can_save && (!connected || editing);
  const choosingProfile = showKeyForm && Boolean(profiles?.length);
  const connectedAccounts = accounts.data?.profile_id === connected?.id ? accounts.data?.accounts ?? [] : [];

  function submitKey() {
    if (!showKeyForm || busy || !apiKey.trim()) return;
    setFeedback("");
    findProfiles.mutate();
  }

  return (
    <SettingsPanel testId="workspace-zernio-settings">
      <SettingsSection id="workspace-zernio-key-heading" title={t("API Key")} description={t("Social publishing (Zernio)")} onSubmit={submitKey}
        badge={connected && <Badge variant="success">{t("Configured")}</Badge>}>
        {showKeyForm && <>
          <FormField label={t("Zernio API Key")} htmlFor="workspace-zernio-key" hint={<ZernioKeyLink />}
            error={findProfiles.error && t(findProfiles.error.message)}>
            <Input id="workspace-zernio-key" type="password" autoComplete="off" spellCheck={false} autoFocus={editing}
              value={apiKey} disabled={busy} required maxLength={512} onChange={event => {
                resetKeyForm();
                setApiKey(event.target.value);
              }} />
          </FormField>
          <SettingsActions>
            {!choosingProfile && <Button type="submit" disabled={busy || !apiKey.trim()}>
              {findProfiles.isPending && <Spinner />}{t("Find Zernio profiles")}
            </Button>}
            {editing && <Button type="button" variant="ghost" disabled={busy} onClick={() => {
              resetKeyForm();
              setEditing(false);
            }}>{t("Cancel")}</Button>}
          </SettingsActions>
        </>}
        {connected && !showKeyForm && (
          <SettingsActions>
            <Button type="button" variant="outline" disabled={!settings.data.can_save || busy} onClick={() => {
              resetKeyForm();
              setEditing(true);
            }}>{t("Replace key")}</Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => {
              setFeedback("");
              updateConnection.mutate(true);
            }}>{t("Remove key")}</Button>
          </SettingsActions>
        )}
        {!settings.data.can_save && (
          <p role="status" className="text-sm text-muted-foreground">{t("Zernio settings are temporarily unavailable.")}</p>
        )}
        {!showKeyForm && updateConnection.error && (
          <p role="alert" className="text-sm text-destructive">{t(updateConnection.error.message)}</p>
        )}
        {feedback && <p role="status" className="text-sm text-muted-foreground">{feedback}</p>}
      </SettingsSection>

      <SettingsSection id="workspace-zernio-profile-heading" title={t("Zernio profile")}
        onSubmit={() => { if (choosingProfile && profileId && !busy) { setFeedback(""); updateConnection.mutate(false); } }}>
        {choosingProfile && profiles ? <>
          <OptionSelect id="workspace-zernio-profile" label={t("Zernio profile")} value={profileId} disabled={busy} onChange={setProfileId}
            placeholder={t("Choose a Zernio profile")} options={profiles.map(profile => ({ value: profile.id, label: profile.name }))} />
          <SaveButton pending={updateConnection.isPending} disabled={busy || !profileId}>{t("Save key")}</SaveButton>
          {updateConnection.error && <p role="alert" className="text-sm text-destructive">{t(updateConnection.error.message)}</p>}
        </> : (
          <p role="status" className={connected && profiles?.length !== 0 ? "break-words text-sm font-medium" : "text-sm text-muted-foreground"}>
            {profiles?.length === 0 ? t("Create a company profile in Zernio first.")
              : connected ? connected.name : t("Validate the API key to choose a profile.")}
          </p>
        )}
      </SettingsSection>

      <SettingsSection id="workspace-zernio-accounts-heading" title={t("Connected accounts")}
        description={connected ? t("Connect the accounts you want to use for scheduling.") : undefined}>
        {connected ? <>
          {accounts.isPending ? <LoadingState className="py-4" />
            : accounts.isError ? <p role="alert" className="text-sm text-destructive">{t(accounts.error.message)}</p>
            : connectedAccounts.length > 0 ? (
              <SocialAccountList accounts={connectedAccounts} trailing={account => (
                <Badge variant={account.active ? "success" : "secondary"}>{t(account.active ? "Active" : "Inactive")}</Badge>
              )} />
            ) : <p className="text-sm text-muted-foreground">{t("This Zernio profile has no connected accounts.")}</p>}
          <ConnectAccountButtons disabled={busy} connecting={connectAccount.isPending ? connectAccount.variables : null}
            onConnect={platform => connectAccount.mutate(platform)}>
            <Button type="button" variant="ghost" disabled={accounts.isFetching} onClick={() => void accounts.refetch()}>
              {t("Refresh accounts")}
            </Button>
          </ConnectAccountButtons>
          {connectAccount.error && <p role="alert" className="text-sm text-destructive">{t(connectAccount.error.message)}</p>}
        </> : <p className="text-sm text-muted-foreground">{t("Save a profile before connecting social accounts.")}</p>}
      </SettingsSection>
    </SettingsPanel>
  );
}
