import { BrandColorsEditor } from "@/components/brand-colors-editor";
import { MediaDropzone } from "@/components/ui/media-dropzone";
import { FormField } from "@/components/ui/form-field";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { IconAction } from "@/components/ui/icon-action";
import { EmptyState } from "@/components/ui/empty-state";
import { SaveButton } from "@/components/ui/save-button";
import { SettingsPanel, SettingsSection, SettingsActions } from "@/components/ui/settings-panel";
import { Spinner, LoadingState } from "@/components/ui/spinner";
import { useState, useEffect, useMemo } from "react";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { useAuth } from "@/lib/auth";
import { GenerationProviderSettingsCard } from "@/components/generation-provider-settings";
import { ZernioKeyLink, SocialAccountList, ConnectAccountButtons } from "@/components/social-account";
import { TextChoice } from "@/components/post-form-parts";
import { identityConfig, supabase } from "@/lib/supabase";
import { SignInMethodsCard } from "@/components/sign-in-methods-card";
import { IMAGE_ACCEPT, uploadViaPresign } from "@/lib/upload";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getSettingsNavGroups, resolveSettingsSection, SettingsPageLayout } from "@/components/settings-page-layout";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { Building2, ImagePlus, Trash2, X } from "lucide-react";
import {
  DEFAULT_STYLE_CATALOG,
  type StyleCatalog,
  type BrandReferencePhotosResponse,
  type SocialAccount,
  type SocialStatusResponse,
} from "@shared/schema";
import { Textarea } from "@/components/ui/textarea";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { type SocialPlatform } from "@shared/social-platforms";

function isValidHex(val: string) {
  return /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/.test(val);
}

/**
 * Phase 12.3: only affiliates configure their own API keys in /settings.
 * Admins use the shared platform key managed in /admin → Platform API Keys.
 */
function usesOwnApiKey(profile: { is_admin?: boolean; is_affiliate?: boolean } | null): boolean {
  return profile?.is_affiliate === true;
}

const groups = getSettingsNavGroups();

export default function SettingsPage() {
  const { user, session, profile, brand, refreshBrand, refreshProfile } = useAuth();
  const { toast } = useToast();
  const { t } = useTranslation();
  const identity = identityConfig();
  const [, navigate] = useLocation();
  const search = useSearch();
  const activeSection = new URLSearchParams(search).get("social_connected")
    ? "social"
    : resolveSettingsSection(search, groups);

  const [colors, setColors] = useState<string[]>([
    brand?.color_1 || "#000000",
    brand?.color_2 || "#6B7280",
    ...[brand?.color_3, brand?.color_4].filter((color): color is string => !!color),
  ]);
  const [savingColors, setSavingColors] = useState(false);

  const [logoFile, setLogoFile] = useState<File | null>(null);
  const logoPreview = useMemo(() => logoFile && URL.createObjectURL(logoFile), [logoFile]);
  useEffect(() => () => { if (logoPreview) URL.revokeObjectURL(logoPreview); }, [logoPreview]);
  const [savingLogo, setSavingLogo] = useState(false);

  const [companyName, setCompanyName] = useState(brand?.company_name || "");
  const [companyType, setCompanyType] = useState(brand?.company_type || "");
  const [brandStyle, setBrandStyle] = useState(brand?.mood || "");
  const [savingBrandInfo, setSavingBrandInfo] = useState(false);

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);

  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);

  // Phase 19 (SET-02 + SET-03): Style tab state — reference photos + style description
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [styleDescription, setStyleDescription] = useState(brand?.style_description ?? "");
  const [savingStyleDesc, setSavingStyleDesc] = useState(false);

  // Phase 12.3: affiliate Gemini key (mirror of OpenAI pattern). Admins use platform key.
  const [geminiApiKey, setGeminiApiKey] = useState(profile?.api_key ?? "");
  const [savingGeminiKey, setSavingGeminiKey] = useState(false);

  // Phase 21.1 (GATE-06): affiliate OpenRouter key — the BYO key for every AI
  // call that routes through the OpenRouter gateway (text, image, carousel,
  // enhancement, transcription, caption). The Gemini key above is retained but
  // is now scoped to video generation/editing only, which is a GATE-08-frozen
  // direct-Google path. profiles.openai_api_key and profiles.image_provider are
  // retained dead server-side but are no longer editable here.
  const [openrouterApiKey, setOpenrouterApiKey] = useState(profile?.openrouter_api_key ?? "");
  const [savingOpenrouterKey, setSavingOpenrouterKey] = useState(false);

  // Zernio Social Publishing (Phase P3): BYOK key + connected accounts.
  const [zernioKeyInput, setZernioKeyInput] = useState("");
  const [editingZernioKey, setEditingZernioKey] = useState(false);
  const [savingZernioKey, setSavingZernioKey] = useState(false);
  const [removingZernioKey, setRemovingZernioKey] = useState(false);
  const [connectingPlatform, setConnectingPlatform] = useState<SocialPlatform | null>(null);
  const [pendingDisconnectAccountId, setPendingDisconnectAccountId] = useState<string | null>(null);
  const [disconnectingAccount, setDisconnectingAccount] = useState(false);

  const socialStatusQuery = useQuery<SocialStatusResponse>({
    queryKey: ["/api/social/status"],
    enabled: activeSection === "social",
  });
  const socialStatus = socialStatusQuery.data;
  const socialAccountsQuery = useQuery<{ configured: boolean; mode?: "byok" | "global"; accounts: SocialAccount[] }>({
    queryKey: ["/api/social/accounts"],
    enabled: activeSection === "social" && socialStatus?.configured === true,
  });
  const socialAccounts = (socialAccountsQuery.data?.accounts ?? [])
    .filter(account => account.is_active && account.connection_mode === socialStatus?.mode);
  const changingZernioKey = savingZernioKey || removingZernioKey;

  // Consume the OAuth result once while keeping Social as the selected setting.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connectedPlatform = params.get("social_connected");
    if (!connectedPlatform) return;

    toast({
      title: t("Account connected"),
      description: t("Your {platform} account is now connected.").replace("{platform}", connectedPlatform),
    });
    void queryClient.invalidateQueries({ queryKey: ["/api/social/accounts"] });
    void queryClient.invalidateQueries({ queryKey: ["/api/social/status"] });

    for (const field of ["social_connected", "connected", "profileId", "accountId", "username"]) {
      params.delete(field);
    }
    params.set("tab", "social");
    navigate("/settings?" + params.toString() + window.location.hash, { replace: true });
  }, [navigate, search, t, toast]);

  const { data: styleCatalog } = useQuery<StyleCatalog>({
    queryKey: ["/api/style-catalog"],
  });
  const styles = styleCatalog?.styles || DEFAULT_STYLE_CATALOG.styles;
  const { data: refPhotos, isError: failedPhotos, refetch: retryPhotos, isLoading: loadingPhotos } = useQuery<BrandReferencePhotosResponse>({
    queryKey: ["/api/brand/reference-photos"],
    enabled: !!brand,
  });
  const photos = refPhotos?.photos ?? [];
  const selectedStyleOption = styles.find((item) => item.id === brandStyle);
  const authProviders = Array.from(
    new Set(
      [
        ...(Array.isArray(user?.app_metadata?.providers) ? user.app_metadata.providers : []),
        user?.app_metadata?.provider,
      ]
        .map((provider) => String(provider || "").trim().toLowerCase())
        .filter(Boolean),
    ),
  );
  const hasPasswordProvider = authProviders.includes("email");

  // This page is keyed by the signed-in account. Refreshes after one save
  // must leave edits made in other sections alone.
  const savedColors = [brand?.color_1, brand?.color_2, brand?.color_3, brand?.color_4].filter(Boolean);
  useUnsavedChanges(Boolean(logoFile || uploadingPhoto || newPassword || confirmPassword || zernioKeyInput ||
    geminiApiKey.trim() !== (profile?.api_key ?? "") || openrouterApiKey.trim() !== (profile?.openrouter_api_key ?? "") ||
    (brand && (companyName.trim() !== brand.company_name || companyType.trim() !== brand.company_type ||
      brandStyle !== brand.mood || styleDescription.trim() !== (brand.style_description ?? "") ||
      colors.join() !== savedColors.join()))));

  async function handleSaveLogo() {
    if (!brand || !logoFile || !user) return;
    setSavingLogo(true);
    const sb = supabase();

    let publicUrl: string;
    try {
      publicUrl = await uploadViaPresign({ kind: "brand-logo", file: logoFile });
    } catch (uploadError) {
      toast({
        title: t("Upload failed"),
        description: uploadError instanceof Error ? uploadError.message : String(uploadError),
        variant: "destructive",
      });
      setSavingLogo(false);
      return;
    }

    const { error } = await sb.from("brands").update({ logo_url: publicUrl }).eq("id", brand.id);
    setSavingLogo(false);

    if (error) {
      toast({ title: t("Failed to save logo"), description: error.message, variant: "destructive" });
    } else {
      await refreshBrand();
      setLogoFile(null);
      toast({ title: t("Logo updated successfully") });
    }
  }

  async function handleSaveColors() {
    if (!brand) return;
    if (colors.some((c) => !isValidHex(c))) {
      toast({
        title: t("Invalid hex color"),
        description: t("Colors must be in #RRGGBB or #RGB format."),
        variant: "destructive",
      });
      return;
    }

    setSavingColors(true);
    const sb = supabase();
    const { error } = await sb
      .from("brands")
      .update({
        color_1: colors[0],
        color_2: colors[1],
        color_3: colors[2] || null,
        color_4: colors[3] || null,
      })
      .eq("id", brand.id);
    setSavingColors(false);

    if (error) {
      toast({ title: t("Failed to save colors"), description: error.message, variant: "destructive" });
    } else {
      await refreshBrand();
      toast({ title: t("Brand colors updated") });
    }
  }

  async function handleSaveBrandInfo() {
    if (!brand) return;
    if (!companyName.trim() || !companyType.trim() || !brandStyle.trim()) {
      toast({ title: t("All fields are required"), variant: "destructive" });
      return;
    }

    setSavingBrandInfo(true);
    const sb = supabase();
    const { error } = await sb
      .from("brands")
      .update({
        company_name: companyName.trim(),
        company_type: companyType.trim(),
        mood: brandStyle.trim(),
      })
      .eq("id", brand.id);
    setSavingBrandInfo(false);

    if (error) {
      toast({ title: t("Failed to save brand info"), description: error.message, variant: "destructive" });
    } else {
      await refreshBrand();
      toast({ title: t("Brand information updated") });
    }
  }

  async function handleSetPassword() {
    if (!newPassword || !confirmPassword) {
      toast({ title: t("Please fill in all fields"), variant: "destructive" });
      return;
    }

    if (newPassword.length < 6) {
      toast({ title: t("Password must be at least 6 characters"), variant: "destructive" });
      return;
    }

    if (newPassword !== confirmPassword) {
      toast({ title: t("Passwords do not match"), variant: "destructive" });
      return;
    }

    const sb = supabase();
    setSavingPassword(true);
    const { error } = await sb.auth.updateUser({ password: newPassword });
    setSavingPassword(false);

    if (error) {
      toast({ title: t("Failed to update password"), description: error.message, variant: "destructive" });
      return;
    }

    setNewPassword("");
    setConfirmPassword("");
    toast({
      title: t("Password updated"),
      description: t("You can now sign in using email and password."),
    });
  }

  async function handleDeleteAccount() {
    if (deletingAccount) return;
    setDeletingAccount(true);
    try {
      await apiRequest("DELETE", "/api/account");
      setShowDeleteDialog(false);
      const { error } = await supabase().auth.signOut();
      if (error) toast({ title: t("Sign out failed. Try again."), variant: "destructive" });
    } catch {
      toast({ title: t("Failed to delete account"), variant: "destructive" });
    } finally {
      setDeletingAccount(false);
    }
  }

  // Phase 19 (SET-02): upload reference photo
  async function handleUploadPhoto(file: File) {
    if (!brand || !user) return;
    if (file.size > 5 * 1024 * 1024) {
      toast({ title: t("File too large"), description: t("Max 5MB per photo"), variant: "destructive" });
      return;
    }
    if (photos.length >= 10) {
      toast({ title: t("Limit reached"), description: t("Maximum 10 reference photos"), variant: "destructive" });
      return;
    }
    setUploadingPhoto(true);

    try {
      const publicUrl = await uploadViaPresign({ kind: "brand-reference", file });
      await apiRequest("POST", "/api/brand/reference-photos", { photo_url: publicUrl });
      await retryPhotos();
    } catch (uploadError) {
      toast({
        title: t("Upload failed"),
        description: uploadError instanceof Error ? uploadError.message : String(uploadError),
        variant: "destructive",
      });
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleDeletePhoto(photoId: string) {
    if (uploadingPhoto || !window.confirm(t("Remove this reference photo?"))) return;
    setUploadingPhoto(true);
    try {
      await apiRequest("DELETE", `/api/brand/reference-photos/${photoId}`);
      await retryPhotos();
    } catch {
      toast({ title: t("Could not remove the photo."), variant: "destructive" });
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleSaveStyleDescription() {
    setSavingStyleDesc(true);
    try {
      await apiRequest("PATCH", "/api/brand/style-description", {
        style_description: styleDescription.trim() || null,
      });
      await refreshBrand();
      toast({ title: t("Style description saved") });
    } catch {
      toast({ title: t("Could not save the style description."), variant: "destructive" });
    } finally {
      setSavingStyleDesc(false);
    }
  }

  async function handleSaveGeminiApiKey() {
    if (!user) return;
    const key = geminiApiKey.trim();
    setSavingGeminiKey(true);
    const sb = supabase();
    const { error } = await sb.from("profiles").update({ api_key: key || null }).eq("id", user.id);
    setSavingGeminiKey(false);

    if (error) {
      toast({ title: t("Failed to save Gemini API key"), description: error.message, variant: "destructive" });
      return;
    }

    await refreshProfile();
    toast({ title: t("Gemini API key saved") });
  }

  // Phase 21.1 (GATE-06): provision / rotate the affiliate's own OpenRouter key.
  // No client-side format validation — the key is validated server-side on the
  // first real gateway call, same as the Gemini key field.
  async function handleSaveOpenrouterApiKey() {
    if (!user) return;
    const key = openrouterApiKey.trim();
    setSavingOpenrouterKey(true);
    const sb = supabase();
    const { error } = await sb.from("profiles").update({ openrouter_api_key: key || null }).eq("id", user.id);
    setSavingOpenrouterKey(false);

    if (error) {
      toast({ title: t("Failed to save OpenRouter API key"), description: error.message, variant: "destructive" });
      return;
    }

    await refreshProfile();
    toast({ title: t("OpenRouter API key saved") });
  }

  async function handleSaveZernioKey() {
    const key = zernioKeyInput.trim();
    if (!key || changingZernioKey) return;
    setSavingZernioKey(true);
    try {
      await apiRequest("PUT", "/api/social/zernio-key", { api_key: key });
      await queryClient.invalidateQueries({ queryKey: ["/api/social/status"] });
      await queryClient.invalidateQueries({ queryKey: ["/api/social/accounts"] });
      setZernioKeyInput("");
      setEditingZernioKey(false);
      toast({ title: t("Zernio key validated") });
    } catch (error: any) {
      toast({
        title: t("Invalid Zernio key"),
        description: String(error?.message || t("Could not validate this key.")),
        variant: "destructive",
      });
    } finally {
      setSavingZernioKey(false);
    }
  }

  async function handleRemoveZernioKey() {
    setRemovingZernioKey(true);
    try {
      await apiRequest("DELETE", "/api/social/zernio-key");
      await queryClient.invalidateQueries({ queryKey: ["/api/social/status"] });
      await queryClient.invalidateQueries({ queryKey: ["/api/social/accounts"] });
      toast({ title: t("Zernio key removed") });
    } catch (error: any) {
      toast({
        title: t("Failed to remove Zernio key"),
        description: String(error?.message || ""),
        variant: "destructive",
      });
    } finally {
      setRemovingZernioKey(false);
    }
  }

  async function handleConnectSocial(platform: SocialPlatform) {
    setConnectingPlatform(platform);
    try {
      const res = await apiRequest("POST", "/api/social/connect", { platform });
      const data = (await res.json()) as { auth_url: string };
      window.location.assign(data.auth_url);
    } catch (error: any) {
      toast({
        title: t("Failed to connect account"),
        description: String(error?.message || ""),
        variant: "destructive",
      });
      setConnectingPlatform(null);
    }
  }

  async function handleDisconnectAccount() {
    if (!pendingDisconnectAccountId) return;
    setDisconnectingAccount(true);
    try {
      await apiRequest("DELETE", `/api/social/accounts/${pendingDisconnectAccountId}`);
      queryClient.invalidateQueries({ queryKey: ["/api/social/accounts"] });
      queryClient.invalidateQueries({ queryKey: ["/api/social/status"] });
      toast({ title: t("Account disconnected") });
      setPendingDisconnectAccountId(null);
    } catch (error: any) {
      toast({
        title: t("Failed to disconnect account"),
        description: String(error?.message || ""),
        variant: "destructive",
      });
    } finally {
      setDisconnectingAccount(false);
    }
  }

  return (
    <SettingsPageLayout
      title={t("Settings")}
      description={t("Manage your account settings and brand configuration.")}
      groups={groups}
      activeSection={activeSection}
      titleTestId="text-settings-title"
    >
      {activeSection !== "social" && !brand && (
        <EmptyState icon={Building2} title={t("No brand configured. Please complete onboarding first.")} />
      )}

      {activeSection === "info" && brand && (
        <SettingsPanel>
          <SettingsSection id="company-information" title={t("Company Information")} description={t("Your company details used in AI-generated content")}
            onSubmit={() => void handleSaveBrandInfo()}>
            <div className="grid gap-x-4 gap-y-field sm:grid-cols-2">
              <FormField label={t("Company Name")} htmlFor="company-name">
                <Input id="company-name" value={companyName} onChange={(e) => setCompanyName(e.target.value)}
                  placeholder={t("e.g., Acme Inc")} data-testid="input-company-name" />
              </FormField>
              <FormField label={t("Industry / Type")} htmlFor="company-type">
                <Input id="company-type" value={companyType} onChange={(e) => setCompanyType(e.target.value)}
                  placeholder={t("e.g., Tech Startup, Fashion Brand, Restaurant")} data-testid="input-company-type" />
              </FormField>
            </div>
            <FormField label={t("Style")}>
              <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
                {styles.map(({ id, label, description }) => (
                  <TextChoice key={id} label={t(label)} description={t(description)} selected={brandStyle === id}
                    onClick={() => setBrandStyle(id)} data-testid={`brand-style-card-${id}`} />
                ))}
              </div>
            </FormField>
            <SaveButton pending={savingBrandInfo} disabled={!companyName.trim() || !companyType.trim() || !brandStyle.trim()} data-testid="button-save-brand-info">
              {t("Save Info")}
            </SaveButton>
          </SettingsSection>

          {identity ? <SignInMethodsCard config={identity} /> : (
            <SettingsSection id="account-security" title={t("Account Security")} onSubmit={() => void handleSetPassword()}
              description={hasPasswordProvider
                ? t("Change your password to keep your account secure.")
                : t("Set a password to sign in with email/password in addition to social login.")}>
              <p className="text-sm text-muted-foreground">
                <span className="font-medium text-foreground">{user?.email || "-"}</span>
                {" · "}{t("Login methods")}: {authProviders.length ? authProviders.join(", ") : t("Unknown")}
              </p>
              <div className="grid gap-x-4 gap-y-field sm:grid-cols-2">
                <FormField label={t("New password")} htmlFor="new-password">
                  <Input id="new-password" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={t("At least 6 characters")} data-testid="input-settings-new-password" />
                </FormField>
                <FormField label={t("Confirm password")} htmlFor="confirm-password">
                  <Input id="confirm-password" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder={t("Repeat your password")} data-testid="input-settings-confirm-password" />
                </FormField>
              </div>
              <SaveButton pending={savingPassword} data-testid="button-settings-save-password">
                {hasPasswordProvider ? t("Update Password") : t("Set Password")}
              </SaveButton>
            </SettingsSection>
          )}

          {usesOwnApiKey(profile) && <>
            <SettingsSection id="openrouter-key" title={t("OpenRouter API Key")} onSubmit={() => void handleSaveOpenrouterApiKey()}
              description={t("Used by affiliate accounts when Xareable is selected for image and caption generation. Create a key at openrouter.ai/keys.")}>
              <Input aria-labelledby="openrouter-key" type="password" autoComplete="off" value={openrouterApiKey}
                onChange={(e) => setOpenrouterApiKey(e.target.value)} placeholder="sk-or-v1-..." data-testid="input-openrouter-api-key" />
              <SaveButton pending={savingOpenrouterKey} data-testid="button-save-openrouter-api-key">{t("Save OpenRouter Key")}</SaveButton>
            </SettingsSection>
            <SettingsSection id="gemini-key" title={t("Gemini API Key (video only)")} onSubmit={() => void handleSaveGeminiApiKey()}
              description={t("Used only for video generation and editing, which still call Google directly. Everything else uses your OpenRouter key above. Leave empty if you do not create videos.")}>
              <Input aria-labelledby="gemini-key" type="password" autoComplete="off" value={geminiApiKey}
                onChange={(e) => setGeminiApiKey(e.target.value)} placeholder="AIza..." data-testid="input-gemini-api-key" />
              <SaveButton pending={savingGeminiKey} data-testid="button-save-gemini-api-key">{t("Save Gemini Key")}</SaveButton>
            </SettingsSection>
          </>}

          {user && session?.user.id === user.id && (
            <GenerationProviderSettingsCard key={user.id} userId={user.id} accessToken={session.access_token} />
          )}

          <SettingsSection id="delete-account" title={t("Delete Account")}
            description={t("Permanently delete your account and all associated data. This action cannot be undone.")}>
            <Button variant="destructive" onClick={() => setShowDeleteDialog(true)} data-testid="button-delete-account">
              <Trash2 aria-hidden="true" />{t("Delete Account")}
            </Button>
          </SettingsSection>
        </SettingsPanel>
      )}

      {activeSection === "colors" && brand && (
        <SettingsPanel>
          <SettingsSection id="brand-colors" title={t("Colors")} description={t("Colors used in your AI-generated posts (2-4 colors)")}>
            <BrandColorsEditor colors={colors} onChange={setColors} />
            <SaveButton type="button" onClick={handleSaveColors} pending={savingColors} data-testid="button-save-colors">{t("Save Colors")}</SaveButton>
          </SettingsSection>
        </SettingsPanel>
      )}

      {activeSection === "logo" && brand && (
        <SettingsPanel>
          <SettingsSection id="brand-logo" title={t("Logo")} description={t("Your logo used in AI-generated posts")}>
            <MediaDropzone className="max-w-md" label={t("Upload logo")} hint={t("PNG, JPG, WEBP or GIF up to 5MB")} accept={IMAGE_ACCEPT}
              previewUrl={logoPreview || brand.logo_url} pending={savingLogo} onFiles={([file]) => setLogoFile(file)}
              onRemove={logoPreview ? () => setLogoFile(null) : undefined}
              testId="brand-logo-upload" inputTestId="input-logo-file-settings" />
            {logoFile && (
              <SaveButton type="button" onClick={handleSaveLogo} pending={savingLogo} data-testid="button-save-logo">{t("Save Logo")}</SaveButton>
            )}
          </SettingsSection>
        </SettingsPanel>
      )}

      {activeSection === "style" && brand && (
        <SettingsPanel>
          <SettingsSection id="style-references" title={t("Style References")} badge={<Badge variant="secondary">{photos.length} / 10</Badge>}
            description={t("Up to 10 reference photos used to style your AI-generated content")}>
            {loadingPhotos && <LoadingState />}
            {failedPhotos && <Button variant="outline" onClick={() => void retryPhotos()}>{t("Retry")} · {t("Style References")}</Button>}
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 xl:grid-cols-5">
              {photos.map((photo) => (
                <div key={photo.id} className="group relative aspect-square overflow-hidden rounded-xl border">
                  <img src={photo.photo_url} alt={t("Reference photo")} className="h-full w-full object-cover" />
                  <IconAction icon={X} label={t("Remove")} variant="overlay" onHover onClick={() => handleDeletePhoto(photo.id)}
                    className="absolute right-1.5 top-1.5 text-white hover:text-white" data-testid="button-delete-reference-photo" />
                </div>
              ))}
              {!loadingPhotos && !failedPhotos && photos.length < 10 && (
                <MediaDropzone className="aspect-square h-auto" label={t("Add photo")} hint={t("Up to 5MB")} icon={ImagePlus} accept={IMAGE_ACCEPT}
                  pending={uploadingPhoto} onFiles={([file]) => handleUploadPhoto(file)} testId="label-upload-reference-photo" />
              )}
            </div>
          </SettingsSection>
          <SettingsSection id="visual-style" title={t("Visual Style")} onSubmit={() => void handleSaveStyleDescription()}
            description={t("Describe your visual style in words — used as context in AI generation")}>
            <Textarea aria-labelledby="visual-style" value={styleDescription} onChange={(e) => setStyleDescription(e.target.value)} maxLength={1000}
              placeholder={t("e.g., Clean and minimalist with warm earthy tones, natural textures...")}
              className="min-h-32" data-testid="textarea-style-description" />
            <SettingsActions note={<span className="tabular-nums">{styleDescription.length}/1000</span>}>
              <SaveButton pending={savingStyleDesc} data-testid="button-save-style-description">{t("Save Style")}</SaveButton>
            </SettingsActions>
          </SettingsSection>
        </SettingsPanel>
      )}

      {activeSection === "social" && (
        <SettingsPanel>
          <SettingsSection id="personal-publishing-connection" title={t("Social publishing (Zernio)")} description={t("Choose how Xareable connects to Zernio.")}
            onSubmit={() => void handleSaveZernioKey()}
            badge={socialStatus?.configured && <Badge variant="success" data-testid="badge-social-configured">{t("Configured")}</Badge>}>
            {socialStatusQuery.isPending ? <LoadingState className="py-4" /> : socialStatusQuery.isError || !socialStatus ? (
              <div className="space-y-3">
                <p role="alert" className="text-sm text-destructive">{t("Could not load publishing settings.")}</p>
                <Button type="button" variant="outline" size="sm" onClick={() => void socialStatusQuery.refetch()}>{t("Retry")}</Button>
              </div>
            ) : <>
              {socialStatus.mode === "global" && (
                <div data-testid="alert-social-global-mode" className="space-y-1 text-sm">
                  <p className="font-medium">{t("Provided by the platform")}</p>
                  <p className="text-muted-foreground">{t("Your own API key is optional.")}</p>
                </div>
              )}
              {socialStatus.mode === "byok" && <p className="text-sm font-medium">{t("Your Zernio key is saved.")}</p>}
              {socialStatus.configured && !editingZernioKey ? (
                <SettingsActions>
                  <Button type="button" variant="outline" disabled={changingZernioKey} onClick={() => setEditingZernioKey(true)}>
                    {t(socialStatus.mode === "byok" ? "Replace key" : "Add your own key")}
                  </Button>
                  {socialStatus.mode === "byok" && (
                    <Button type="button" variant="ghost" onClick={handleRemoveZernioKey} disabled={changingZernioKey} data-testid="button-remove-zernio-key">
                      {removingZernioKey && <Spinner />}{t("Remove key")}
                    </Button>
                  )}
                </SettingsActions>
              ) : <>
                <FormField label={t("Zernio API Key")} htmlFor="zernio-api-key" hint={<ZernioKeyLink />}>
                  <Input id="zernio-api-key" type="password" autoComplete="off" autoFocus={editingZernioKey} spellCheck={false}
                    value={zernioKeyInput} onChange={event => setZernioKeyInput(event.target.value)} placeholder="zk_..."
                    disabled={changingZernioKey} data-testid="input-zernio-api-key" />
                </FormField>
                <SettingsActions>
                  <SaveButton pending={savingZernioKey} disabled={changingZernioKey || !zernioKeyInput.trim()} data-testid="button-save-zernio-key">{t("Save key")}</SaveButton>
                  {editingZernioKey && (
                    <Button type="button" variant="ghost" disabled={changingZernioKey} onClick={() => {
                      setZernioKeyInput("");
                      setEditingZernioKey(false);
                    }}>{t("Cancel")}</Button>
                  )}
                </SettingsActions>
              </>}
            </>}
          </SettingsSection>

          <SettingsSection id="personal-connected-accounts" title={t("Connected accounts")} description={t("Choose where posts can be published and scheduled.")}>
            {socialStatusQuery.isPending ? <LoadingState className="py-4" />
              : !socialStatus?.configured ? <p className="text-sm text-muted-foreground">{t("Connect a publishing service to add social accounts.")}</p> : <>
                {socialAccountsQuery.isPending ? <LoadingState className="py-4" /> : socialAccountsQuery.isError ? (
                  <div className="space-y-2">
                    <p role="alert" className="text-sm text-destructive">{t("Could not load connected accounts.")}</p>
                    <Button variant="outline" size="sm" onClick={() => void socialAccountsQuery.refetch()}>{t("Retry")}</Button>
                  </div>
                ) : socialAccounts.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("No accounts connected yet.")}</p>
                ) : (
                  <SocialAccountList testIdPrefix="row-connected-account-"
                    accounts={socialAccounts.map(({ id, platform, username, display_name }) => ({ id, platform, username, name: display_name }))}
                    trailing={account => (
                      <Button variant="ghost" size="sm" disabled={changingZernioKey} onClick={() => setPendingDisconnectAccountId(account.id)}
                        data-testid={`button-disconnect-account-${account.id}`}>{t("Disconnect")}</Button>
                    )} />
                )}
                <ConnectAccountButtons onConnect={handleConnectSocial} connecting={connectingPlatform} disabled={changingZernioKey} />
              </>}
          </SettingsSection>
        </SettingsPanel>
      )}

      <ConfirmDialog open={pendingDisconnectAccountId !== null} onClose={() => setPendingDisconnectAccountId(null)} pending={disconnectingAccount} destructive
        title={t("Disconnect account?")} description={t("You can reconnect it later. Posts already published will not be affected.")}
        confirmLabel={t("Disconnect")} onConfirm={() => void handleDisconnectAccount()} testId="button-confirm-disconnect-account" />
      <ConfirmDialog open={showDeleteDialog} onClose={() => setShowDeleteDialog(false)} pending={deletingAccount} destructive
        title={t("Delete Account")} description={t("This will permanently delete your account, brand, posts, and all associated data. This action cannot be undone.")}
        confirmLabel={t("Delete Account")} onConfirm={() => void handleDeleteAccount()} testId="button-confirm-delete-account" />
    </SettingsPageLayout>
  );
}
