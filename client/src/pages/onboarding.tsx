import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { BrandColorsEditor } from "@/components/brand-colors-editor";
import { TextChoice } from "@/components/post-form-parts";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { LanguageToggle } from "@/components/ui/LanguageToggle";
import { MediaDropzone } from "@/components/ui/media-dropzone";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { XMark } from "@/components/x-mark";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { useAuth } from "@/lib/auth";
import { trackLeadEvent } from "@/lib/marketing";
import { supabase } from "@/lib/supabase";
import { IMAGE_ACCEPT, uploadViaPresign } from "@/lib/upload";
import { DEFAULT_STYLE_CATALOG, type StyleCatalog } from "@shared/schema";

const STEPS = [
  { title: "Your company", description: "What's your company called, and what does it do?" },
  { title: "Brand Colors", description: "Pick 2-4 colors that represent your brand." },
  { title: "Brand Style", description: "What is your business style?" },
  { title: "Upload Logo", description: "Optional: Add your company logo." },
];
const LAST_STEP = STEPS.length - 1;
const validColor = (color: string) => /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color);
function readSetup(key: string) {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key) || "null");
    if (!draft || !Array.isArray(draft.colors) || !draft.colors.every((c: unknown) => typeof c === "string") ||
        draft.colors.length < 2 || draft.colors.length > 4 ||
        ![draft.companyName, draft.companyType, draft.brandStyle].every(v => typeof v === "string") ||
        !Number.isInteger(draft.step) || !STEPS[draft.step]) return null;
    return draft;
  } catch { return null; }
}

export default function OnboardingPage() {
  const { user, refreshBrand, refreshProfile } = useAuth();
  const { toast } = useToast();
  const { t } = useTranslation();
  const key = `xareable.setup:${user?.id}`;
  const [draft] = useState(() => readSetup(key));
  const [step, setStep] = useState<number>(draft?.step ?? 0);
  const [saving, setSaving] = useState(false);
  const [companyName, setCompanyName] = useState<string>(draft?.companyName ?? "");
  const [companyType, setCompanyType] = useState<string>(draft?.companyType ?? "");
  const [colors, setColors] = useState<string[]>(draft?.colors ?? ["#000000", "#6B7280"]);
  const [brandStyle, setBrandStyle] = useState<string>(draft?.brandStyle ?? "");
  const [missingLogo, setMissingLogo] = useState(Boolean(draft?.hadLogo));
  const [logo, setLogo] = useState<File | null>(null);
  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify({ step, companyName, companyType, colors, brandStyle, hadLogo: !!logo || missingLogo }));
    } catch { /* Setup still works without local storage. */ }
  }, [key, step, companyName, companyType, colors, brandStyle, logo, missingLogo]);
  const logoPreview = useMemo(() => logo && URL.createObjectURL(logo), [logo]);
  const { data: styleCatalog } = useQuery<StyleCatalog>({ queryKey: ["/api/style-catalog"] });
  const styles = styleCatalog?.styles || DEFAULT_STYLE_CATALOG.styles;
  const ready = [Boolean(companyName.trim() && companyType.trim()), colors.every(validColor),
    styles.some(style => style.id === brandStyle), !missingLogo][step];

  useEffect(() => () => { if (logoPreview) URL.revokeObjectURL(logoPreview); }, [logoPreview]);

  async function finish() {
    setSaving(true);
    try {
      const name = companyName.trim();
      const type = companyType.trim();
      let logoUrl: string | null = null;
      if (logo) {
        try {
          logoUrl = await uploadViaPresign({ kind: "brand-logo", file: logo });
        } catch (error) {
          toast({ title: t("Logo upload failed"), description: error instanceof Error ? error.message : String(error), variant: "destructive" });
          return;
        }
      }
      const { error } = await supabase().from("brands").insert({
        user_id: user!.id,
        company_name: name,
        company_type: type,
        color_1: colors[0],
        color_2: colors[1],
        color_3: colors[2] || null,
        color_4: colors[3] || null,
        mood: brandStyle,
        logo_url: logoUrl,
      });
      if (error) {
        if (error.code === "23505") {
          await refreshBrand();
          return;
        }
        toast({ title: t("Failed to save brand"), description: error.message, variant: "destructive" });
        return;
      }
      try { sessionStorage.removeItem(key); } catch { /* storage disabled */ }
      await refreshProfile();
      await refreshBrand();
      toast({ title: t("Brand profile created!") });
      void trackLeadEvent({
        content_name: name,
        content_category: "Onboarding",
        full_name: typeof user?.user_metadata?.full_name === "string" ? user.user_metadata.full_name : undefined,
        company_name: name,
        company_type: type,
        answers: {
          company_name: name,
          company_type: type,
          industry: type,
          niche: type,
          mood: brandStyle,
          brand_style: brandStyle,
          color_1: colors[0] || "",
          color_2: colors[1] || "",
          color_3: colors[2] || "",
          color_4: colors[3] || "",
          logo_url: logoUrl || "",
        },
      });
    } catch {
      toast({ title: t("Failed to save brand"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || saving) return;
    if (step < LAST_STEP) setStep(step + 1);
    else void finish();
  }

  return (
    <div className="flex min-h-screen flex-col bg-background" data-testid="onboarding-page">
      <div className="flex items-center justify-between p-4 sm:px-8 sm:py-6">
        <XMark className="size-8" />
        <LanguageToggle />
      </div>
      <div className="mx-auto w-full max-w-xl flex-1 space-y-field px-4 pb-10 pt-4 sm:pt-[8vh]">
        <header className="space-y-2">
          <h1 className="page-title">{t("Set Up Your Brand")}</h1>
          <p className="text-muted-foreground">{t("Tell us about your brand so we can create content that matches your identity.")}</p>
        </header>
        <Card>
          <form onSubmit={submit} className="space-y-field p-5 sm:p-7">
            <div className="space-y-5">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="section-title">{t(STEPS[step].title)}</h2>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground" data-testid="onboarding-step">{t("Step")} {step + 1} {t("of")} {STEPS.length}</span>
              </div>
              <Progress value={((step + 1) / STEPS.length) * 100} className="h-1" aria-label={t("Step")} />
              <p className="text-sm text-muted-foreground">{t(STEPS[step].description)}</p>
            </div>

            {step === 0 && <>
              <FormField label={t("Company Name")} htmlFor="company-name">
                <Input id="company-name" placeholder={t("e.g., Acme Inc.")} value={companyName} onChange={event => setCompanyName(event.target.value)} data-testid="input-company-name" />
              </FormField>
              <FormField label={t("Industry / Niche")} htmlFor="company-type">
                <Input id="company-type" placeholder={t("e.g., E-commerce, SaaS, Restaurant")} value={companyType} onChange={event => setCompanyType(event.target.value)} data-testid="input-company-type" />
              </FormField>
            </>}
            {step === 1 && <BrandColorsEditor colors={colors} onChange={setColors} />}
            {step === 1 && !ready && <p role="alert">{t("Colors must be in #RRGGBB or #RGB format.")}</p>}
            {step === 2 && (
              <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label={t("Brand Style")}>
                {styles.map(({ id, label, description }) => (
                  <TextChoice key={id} selected={brandStyle === id} label={t(label)} description={t(description)} onClick={() => setBrandStyle(id)} data-testid={`style-${id}`} />
                ))}
              </div>
            )}
            {step === 3 && missingLogo && <p role="status">
              {t("Upload your logo again or continue without it.")}
              <Button type="button" variant="ghost" onClick={() => setMissingLogo(false)}>{t("Dismiss")}</Button>
            </p>}
            {step === 3 && (
              <MediaDropzone label={t("Upload logo")} hint={t("PNG, JPG, WEBP or GIF up to 5MB")} accept={IMAGE_ACCEPT} className="h-48" previewUrl={logoPreview}
                pending={saving && !!logo} onFiles={([file]) => { setLogo(file); setMissingLogo(false); }} onRemove={() => setLogo(null)} testId="upload-logo-zone" inputTestId="input-logo-file" />
            )}

            <div className="flex items-center justify-between gap-3">
              {step > 0 ? (
                <Button type="button" variant="ghost" disabled={saving} onClick={() => setStep(step - 1)} data-testid="button-back">
                  <ArrowLeft aria-hidden="true" />{t("Back")}
                </Button>
              ) : <span />}
              {step < LAST_STEP ? (
                <Button type="submit" disabled={!ready} data-testid="button-next">{t("Next")}<ArrowRight aria-hidden="true" /></Button>
              ) : (
                <Button type="submit" disabled={saving} data-testid="button-finish">
                  {saving ? <Spinner /> : <Check aria-hidden="true" />}{t(logo ? "Complete Setup" : "Finish without a logo")}
                </Button>
              )}
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}
