import { useEffect } from "react";
import { PageLoader } from "@/components/page-loader";
import { ColorPicker } from "@/components/ui/color-picker";
import { FormField } from "@/components/ui/form-field";
import { PageHeader } from "@/components/ui/page";
import { SaveButton } from "@/components/ui/save-button";
import { SettingsActions, SettingsPanel, SettingsSection } from "@/components/ui/settings-panel";
import { ZernioGlobalSection } from "@/components/zernio-global-section";
import { useAdminMutation } from "@/hooks/admin/use-admin-mutation";
import { useEdits } from "@/hooks/use-edits";
import { useTranslation } from "@/hooks/useTranslation";
import { useAppSettings } from "@/lib/app-settings";
import type { AppSettings } from "@shared/schema";
import { ObjectStorageSection } from "./object-storage-section";
import { PlatformApiKeysSection } from "./platform-api-keys-section";
import { TextSetting } from "./text-setting";

export function AppSettingsTab() {
  const { t } = useTranslation();
  const { settings, refresh, applySettings } = useAppSettings();
  const form = useEdits<AppSettings>(settings);

  useEffect(() => { void refresh(); }, [refresh]);

  const save = useAdminMutation<Partial<AppSettings>, AppSettings>({
    request: body => ["PATCH", "/api/admin/settings", body],
    refresh: [["/api/settings"]],
    success: "App settings updated successfully",
    onSuccess: updated => { applySettings(updated); form.reset(); },
  });

  if (!settings) return <PageLoader />;

  return (
    <>
      <PageHeader title={t("App Settings")} />
      <SettingsPanel>
        <SettingsSection title={t("App Branding")} description={t("Configure the application name and branding")} onSubmit={() => save.mutate(form.edits)}>
          <TextSetting id="app_name" label={t("App Name")} value={form.value.app_name} onChange={value => form.set("app_name", value)}
            placeholder={t("Your app name")} />
          <TextSetting id="app_tagline" label={t("Tagline")} value={form.value.app_tagline} onChange={value => form.set("app_tagline", value)}
            placeholder={t("AI-Powered Social Media Content Creation")} />
          <TextSetting id="app_description" label={t("Description")} value={form.value.app_description} rows={2}
            onChange={value => form.set("app_description", value)} placeholder={t("Brief description of your application")} />
          <FormField label={t("Browser bar color")} hint={t("Used by phones around the site and by the installed app")}>
            <ColorPicker value={form.value.primary_color} label={t("Browser bar color")} className="h-11 w-24 rounded-md border"
              onChange={value => form.set("primary_color", value)} />
          </FormField>
          <SettingsActions>
            <SaveButton pending={save.isPending} disabled={!form.dirty}>{t("Save Changes")}</SaveButton>
          </SettingsActions>
        </SettingsSection>

        <PlatformApiKeysSection />
        <ObjectStorageSection />
        <ZernioGlobalSection />
      </SettingsPanel>
    </>
  );
}
