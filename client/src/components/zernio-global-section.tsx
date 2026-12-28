import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { SettingRow } from "@/components/ui/form-field";
import { KeyField } from "@/components/ui/key-field";
import { SaveButton } from "@/components/ui/save-button";
import { SettingsActions, SettingsSection } from "@/components/ui/settings-panel";
import { LoadingState } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { useAdminMutation } from "@/hooks/admin/use-admin-mutation";
import { useTranslation } from "@/hooks/useTranslation";
import type { AdminZernioSettingsPatch, AdminZernioSettingsResponse } from "@shared/schema";

const endpoint = "/api/admin/social/zernio";

/** The platform's Zernio key, used by people without their own. See docs/zernio-social-publishing.md. */
export function ZernioGlobalSection() {
  const { t } = useTranslation();
  const [key, setKey] = useState("");
  const { data, isLoading } = useQuery<AdminZernioSettingsResponse>({ queryKey: [endpoint] });
  const save = useAdminMutation<AdminZernioSettingsPatch>({
    request: patch => ["PATCH", endpoint, patch],
    refresh: [[endpoint]],
    success: (_, patch) => ({
      title: t(patch.api_key ? "Zernio key saved" : patch.api_key === null ? "Zernio key removed"
        : patch.enabled ? "Global Zernio publishing enabled" : "Global Zernio publishing disabled"),
    }),
    failure: "Failed to update Zernio settings",
    onSuccess: () => setKey(""),
  });

  return (
    <SettingsSection title={t("Zernio (Global)")}
      description={t("A single platform-wide Zernio API key. When enabled, users without their own Zernio key publish through this platform key.")}
      badge={data?.key_masked && (data.verified
        ? <Badge variant="success" data-testid="badge-admin-zernio-verified">{t("Verified")}</Badge>
        : <Badge variant="secondary" data-testid="badge-admin-zernio-unverified">{t("Unverified")}</Badge>)}
      onSubmit={() => save.mutate({ api_key: key.trim() })}>
      {isLoading ? <LoadingState /> : <>
        <KeyField id="admin-zernio-key" label={t("Zernio API Key")} placeholder="zk_…" value={key} onChange={setKey}
          current={data?.key_masked} onClear={() => save.mutate({ api_key: null })} clearing={save.isPending}
          testId="input-admin-zernio-key" clearTestId="button-remove-admin-zernio-key" />
        <SettingRow label={t("Enable global publishing")} htmlFor="admin-zernio-enabled"
          hint={t("Users without their own Zernio key will publish through the platform key.")}>
          <Switch id="admin-zernio-enabled" checked={data?.enabled ?? false} disabled={!data?.key_masked || save.isPending}
            onCheckedChange={enabled => save.mutate({ enabled })} data-testid="switch-admin-zernio-enabled" />
        </SettingRow>
        <SettingsActions>
          <SaveButton pending={save.isPending} disabled={!key.trim()} data-testid="button-save-admin-zernio-key">{t("Save key")}</SaveButton>
        </SettingsActions>
      </>}
    </SettingsSection>
  );
}
