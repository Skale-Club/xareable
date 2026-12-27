import { useQuery } from "@tanstack/react-query";
import { PageLoader } from "@/components/page-loader";
import { FormField, SettingRow } from "@/components/ui/form-field";
import { MediaDropzone } from "@/components/ui/media-dropzone";
import { PageHeader } from "@/components/ui/page";
import { SaveBar } from "@/components/ui/save-bar";
import { SettingsPanel, SettingsSection } from "@/components/ui/settings-panel";
import { Switch } from "@/components/ui/switch";
import { useAdminMutation } from "@/hooks/admin/use-admin-mutation";
import { useEdits } from "@/hooks/use-edits";
import { useTranslation } from "@/hooks/useTranslation";
import { queryClient } from "@/lib/queryClient";
import type { LandingContent } from "@shared/schema";
import { LoadError } from "./load-error";
import { TextSetting } from "./text-setting";
import { useImageUpload } from "./use-image-upload";

const endpoint = "/api/landing/content";
const logoTypes = "image/svg+xml,image/png,image/jpeg";
const photoTypes = "image/png,image/jpeg,image/webp";

type TextField = {
  [Key in keyof LandingContent]: NonNullable<LandingContent[Key]> extends string ? Key : never
}[keyof LandingContent];

export function LandingPageTab() {
  const { t } = useTranslation();
  const { data, isLoading, error } = useQuery<LandingContent>({ queryKey: [endpoint] });
  const form = useEdits<LandingContent>(data);
  const { upload, uploading } = useImageUpload(() => void queryClient.invalidateQueries({ queryKey: [endpoint] }));
  const save = useAdminMutation<Partial<LandingContent>>({
    request: body => ["PATCH", "/api/admin/landing/content", body],
    refresh: [[endpoint]],
    success: "Landing page content updated successfully",
    onSuccess: form.reset,
  });

  if (isLoading) return <PageLoader />;
  if (!data) return <LoadError title={t("Landing page failed to load")} error={error} />;

  const text = (field: TextField, label: string, placeholder: string, options: { rows?: number; hint?: string } = {}) => (
    <TextSetting id={field} label={t(label)} placeholder={t(placeholder)} rows={options.rows} hint={options.hint && t(options.hint)}
      value={form.value[field] as string | null} onChange={value => form.set(field, value as LandingContent[TextField])} />
  );
  const image = (field: TextField, name: string, label: string, hint: string, accept: string) => {
    const address = `/api/admin/landing/upload-${name}`;
    return (
      <FormField label={t(label)} hint={t(hint)}>
        <MediaDropzone label={t("Upload image")} accept={accept} previewUrl={data[field] as string | null}
          pending={uploading === address} onFiles={([file]) => void upload(address, file)} />
      </FormField>
    );
  };
  const alternative = form.value.background_variant === "alternative";

  return (
    <>
      <PageHeader title={t("Landing Page")} />
      <SettingsPanel>
        <SettingsSection title={t("Landing Background")} description={t("Choose which landing background variation is active for all visitors")}>
          <SettingRow label={t("Alternative background")} htmlFor="background_variant"
            hint={t(alternative ? "Alternative version active" : "Solid version active")}>
            <Switch id="background_variant" checked={alternative}
              onCheckedChange={checked => form.set("background_variant", checked ? "alternative" : "solid")} />
          </SettingRow>
        </SettingsSection>

        <SettingsSection title={t("Hero Section")} description={t("Main headline and call-to-action buttons at the top of the page")}>
          {text("hero_badge_text", "Badge Text", "AI-Powered Social Media Content", { hint: "Small badge text that appears above the headline" })}
          {text("hero_headline", "Headline", "Create and Post Stunning Social Posts in Seconds")}
          {text("hero_subtext", "Subtext", "Generate brand-consistent social media images and captions with AI...", { rows: 3 })}
          <div className="grid gap-x-4 gap-y-field sm:grid-cols-2">
            {text("hero_cta_text", "Primary CTA Button", "Start Creating for Free")}
            {text("hero_secondary_cta_text", "Secondary CTA Button", "See How It Works")}
          </div>
          {image("hero_image_url", "hero-image", "Hero Image", "Optional image that appears on the right side of the hero section on desktop screens (PNG, JPEG, WEBP)", photoTypes)}
        </SettingsSection>

        <SettingsSection title={t("Branding")} description={t("Logo and icon for the landing page header/footer and browser tab")}
          className="grid gap-x-4 gap-y-field space-y-0 sm:grid-cols-2">
          {image("logo_url", "logo", "Landing Page Logo", "Appears in header and footer (SVG, PNG, or JPEG)", logoTypes)}
          {image("alt_logo_url", "alt-logo", "Alternative Landing Logo", "Colored mask logo to be revealed on hover (SVG, PNG, or JPEG)", logoTypes)}
          {image("icon_url", "icon", "Favicon / Icon", "Browser tab icon (SVG, PNG, or ICO)", "image/svg+xml,image/png,image/x-icon,image/vnd.microsoft.icon")}
        </SettingsSection>

        <SettingsSection title={t("Features Section")} description={t("Section showcasing the platform's features")}>
          {text("features_title", "Section Title", "Everything You Need to Automate Content")}
          {text("features_subtitle", "Section Subtitle", "From brand setup to publish-ready graphics...", { rows: 2 })}
        </SettingsSection>

        <SettingsSection title={t("How It Works Section")} description={t("Section explaining the three-step process")}>
          {text("how_it_works_title", "Section Title", "How It Works")}
          {text("how_it_works_subtitle", "Section Subtitle", "Three simple steps from idea to publish-ready social media content.", { rows: 2 })}
        </SettingsSection>

        <SettingsSection title={t("Testimonials Section")} description={t("Section displaying user testimonials")}>
          {text("testimonials_title", "Section Title", "Loved by Marketers")}
          {text("testimonials_subtitle", "Section Subtitle", "See what our users are saying about their experience.", { rows: 2 })}
        </SettingsSection>

        <SettingsSection title={t("Bottom CTA Section")} description={t("Final call-to-action section at the bottom of the page")}>
          {text("cta_title", "Section Title", "Ready to Automate Your Content?")}
          {text("cta_subtitle", "Section Subtitle", "Join thousands of marketers who create branded social media content...", { rows: 2 })}
          {text("cta_button_text", "Button Text", "Get Started Free")}
          {image("cta_image_url", "cta-image", "CTA Background Image", "Optional background image for the bottom CTA section (PNG, JPEG, WEBP)", photoTypes)}
        </SettingsSection>
      </SettingsPanel>
      <SaveBar dirty={form.dirty} pending={save.isPending} onDiscard={form.reset} onSave={() => save.mutate(form.edits)} />
    </>
  );
}
