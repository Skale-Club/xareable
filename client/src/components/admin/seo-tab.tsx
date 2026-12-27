import { useEffect } from "react";
import { PageLoader } from "@/components/page-loader";
import { FormField } from "@/components/ui/form-field";
import { MediaDropzone } from "@/components/ui/media-dropzone";
import { PageHeader } from "@/components/ui/page";
import { SaveBar } from "@/components/ui/save-bar";
import { SettingsPanel, SettingsSection } from "@/components/ui/settings-panel";
import { useAdminMutation } from "@/hooks/admin/use-admin-mutation";
import { useEdits } from "@/hooks/use-edits";
import { useTranslation } from "@/hooks/useTranslation";
import { useAppSettings } from "@/lib/app-settings";
import { queryClient } from "@/lib/queryClient";
import type { AppSettings } from "@shared/schema";
import { TextSetting } from "./text-setting";
import { useImageUpload } from "./use-image-upload";

const ogImageEndpoint = "/api/admin/settings/upload-og-image";

export function SeoTab() {
  const { t } = useTranslation();
  const { settings, refresh } = useAppSettings();
  const form = useEdits<AppSettings>(settings);
  const { upload, uploading } = useImageUpload(() => {
    void refresh();
    void queryClient.invalidateQueries({ queryKey: ["/api/settings"] });
  });

  useEffect(() => { void refresh(); }, [refresh]);

  const save = useAdminMutation<Partial<AppSettings>>({
    request: body => ["PATCH", "/api/admin/settings", body],
    refresh: [["/api/settings"]],
    success: "SEO settings updated successfully",
    onSuccess: () => { void refresh().then(form.reset); },
  });

  if (!settings) return <PageLoader />;

  return (
    <>
      <PageHeader title="SEO" />
      <SettingsPanel>
        <SettingsSection title={t("Meta Tags")} description={t("Basic SEO metadata for search engines")}>
          <TextSetting id="meta_title" label={t("Meta Title")} hint={t("The title that appears in search results and browser tabs")}
            value={form.value.meta_title} onChange={value => form.set("meta_title", value)} placeholder={t("Your page title")} />
          <TextSetting id="meta_description" label={t("Meta Description")} rows={3}
            hint={t("A brief description that appears in search results (150-160 characters recommended)")}
            value={form.value.meta_description} onChange={value => form.set("meta_description", value)}
            placeholder={t("Create stunning social media images and captions with AI...")} />
        </SettingsSection>

        <SettingsSection title={t("Open Graph & Social")} description={t("How your site appears when shared on social media")}>
          <FormField label={t("OG Image")} hint={t("Image displayed when your site is shared on Facebook, LinkedIn, etc. Recommended size: 1200x630.")}>
            <MediaDropzone className="aspect-[1200/630] h-auto max-w-md" label={t("Upload image")} accept="image/png,image/jpeg,image/webp"
              previewUrl={settings.og_image_url} pending={uploading === ogImageEndpoint} onFiles={([file]) => void upload(ogImageEndpoint, file)} />
          </FormField>
        </SettingsSection>

        <SettingsSection title={t("Legal Links")} description={t("Terms and Privacy policy URLs (also used for SEO compliance)")}>
          <TextSetting id="seo_terms_url" type="url" label={t("Terms of Service URL")} value={form.value.terms_url}
            onChange={value => form.set("terms_url", value)} placeholder="https://example.com/terms" />
          <TextSetting id="seo_privacy_url" type="url" label={t("Privacy Policy URL")} value={form.value.privacy_url}
            onChange={value => form.set("privacy_url", value)} placeholder="https://example.com/privacy" />
        </SettingsSection>
      </SettingsPanel>
      <SaveBar dirty={form.dirty} pending={save.isPending} onDiscard={form.reset} onSave={() => save.mutate(form.edits)} />
    </>
  );
}
