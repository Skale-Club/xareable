import { Badge } from "@/components/ui/badge";
import { SettingRow } from "@/components/ui/form-field";
import { SaveButton } from "@/components/ui/save-button";
import { SettingsActions, SettingsSection } from "@/components/ui/settings-panel";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { useAdminMutation } from "@/hooks/admin/use-admin-mutation";
import { useEdits } from "@/hooks/use-edits";
import { useTranslation } from "@/hooks/useTranslation";
import type { AdminIntegrationsStatus } from "@shared/schema";
import { TextSetting } from "../text-setting";

export function TagManagerSection({ status }: { status: AdminIntegrationsStatus }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const form = useEdits<Pick<AdminIntegrationsStatus, "gtm_enabled" | "gtm_container_id">>(status);
  const container = (form.value.gtm_container_id ?? "").trim().toUpperCase();
  const valid = /^GTM-[A-Z0-9]+$/.test(container);
  const save = useAdminMutation<void>({
    request: () => ["PATCH", "/api/admin/settings", { gtm_enabled: form.value.gtm_enabled, gtm_container_id: container || null }],
    refresh: [["/api/admin/integrations/status"], ["/api/settings"]],
    success: "Google Tag Manager updated",
    onSuccess: form.reset,
  });

  function submit() {
    if (form.value.gtm_enabled && !valid) {
      toast({
        title: t("Invalid GTM container ID"),
        description: t("Use a valid container ID like GTM-K4QW37F before enabling this integration."),
        variant: "destructive",
      });
      return;
    }
    save.mutate();
  }

  return (
    <SettingsSection title="Google Tag Manager" description={t("Track website events using your GTM container.")} onSubmit={submit}
      badge={status.gtm_active ? <Badge variant="success">{t("Active")}</Badge> : <Badge variant="outline">{t("Inactive")}</Badge>}>
      <SettingRow label={t("Use this integration")} htmlFor="gtm-enabled">
        <Switch id="gtm-enabled" checked={form.value.gtm_enabled} disabled={save.isPending} onCheckedChange={next => form.set("gtm_enabled", next)} />
      </SettingRow>
      <TextSetting id="gtm-container-id" label={t("Container ID")} hint={t("Find this in GTM under Admin > Container Settings")} placeholder="GTM-K4QW37F"
        value={form.value.gtm_container_id} onChange={value => form.set("gtm_container_id", value)} />
      <SettingsActions><SaveButton pending={save.isPending} disabled={!form.dirty}>{t("Save")}</SaveButton></SettingsActions>
    </SettingsSection>
  );
}
