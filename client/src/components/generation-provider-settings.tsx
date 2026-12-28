import { Choice } from "@/components/ui/choice";
import { FormField } from "@/components/ui/form-field";
import { LoadingState } from "@/components/ui/spinner";
import { SaveButton } from "@/components/ui/save-button";
import { SettingsSection, SettingsActions } from "@/components/ui/settings-panel";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { generationProviderSettingsSchema, type GenerationProviderSettings } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTranslation } from "@/hooks/useTranslation";
import { useToast } from "@/hooks/use-toast";

const endpoint = "/api/settings/generation-provider";

interface GenerationProviderSettingsProps {
  userId: string;
  accessToken: string;
}

export function GenerationProviderSettingsCard({ userId, accessToken }: GenerationProviderSettingsProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const queryKey = [endpoint, userId];
  const { data: settings, isError, refetch } = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const response = await fetch(endpoint, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
        signal,
      });
      if (!response.ok) throw new Error("Could not load AI generation settings");
      return generationProviderSettingsSchema.parse(await response.json());
    },
    gcTime: 0,
    staleTime: 0,
  });

  const [providerDraft, setProviderDraft] = useState<GenerationProviderSettings["provider"] | null>(null);
  const [keyInput, setKeyInput] = useState("");
  const [saving, setSaving] = useState(false);

  const requestedProvider = providerDraft ?? settings?.provider;
  const provider = requestedProvider && settings?.providers.includes(requestedProvider) ? requestedProvider : "";
  const allowsOpenAI = settings?.providers.includes("openai");
  const enteringOpenAIKey = provider === "openai" && keyInput.trim().length > 0;
  const needsOpenAIKey = provider === "openai" && !settings?.has_openai_key && !enteringOpenAIKey;
  const canSave = !!settings && !!provider && !saving && !needsOpenAIKey &&
    (provider !== settings.provider || enteringOpenAIKey);

  async function updateSettings(method: "PUT" | "DELETE") {
    setSaving(true);

    try {
      const response = await fetch(endpoint, {
        method,
        cache: "no-store",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...(method === "PUT" ? { "Content-Type": "application/json" } : {}),
        },
        body: method === "PUT"
          ? JSON.stringify({ provider, ...(enteringOpenAIKey ? { openai_api_key: keyInput.trim() } : {}) })
          : undefined,
      });
      if (!response.ok) throw new Error("Could not update AI generation settings");

      const updated = generationProviderSettingsSchema.parse(await response.json());
      await queryClient.cancelQueries({ queryKey, exact: true });
      if (queryClient.getQueryState(queryKey)) {
        queryClient.setQueryData(queryKey, updated);
      }
      setProviderDraft(null);
      setKeyInput("");
      toast({
        title: method === "DELETE"
          ? t("OpenAI key removed.")
          : t("AI generation settings saved."),
      });
    } catch {
      toast({ title: t("Could not update AI generation settings."), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingsSection id="ai-generation-heading" title={t("AI generation")} description={t("Choose the generation provider for your account.")}
      onSubmit={() => { if (canSave) void updateSettings("PUT"); }}>
      {isError ? (
        <div className="flex flex-wrap items-center gap-3" role="alert">
          <p className="text-sm">{t("Could not load AI generation settings.")}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void refetch()}>{t("Try again")}</Button>
        </div>
      ) : !settings ? <LoadingState className="py-4" label={t("Loading AI generation settings…")} /> : <>
        {settings.providers.length === 0 ? (
          <p className="text-sm text-muted-foreground" role="status">{t("No generation providers are enabled for your account.")}</p>
        ) : (
          <div role="group" aria-label={t("Generation provider")} className="grid gap-2 sm:grid-cols-2">
            {settings.providers.map(option => (
              <Choice key={option} selected={provider === option} disabled={saving} className="p-4 text-sm font-medium"
                data-testid={`generation-${option}`} onClick={() => {
                  setProviderDraft(option);
                  if (option === "default") setKeyInput("");
                }}>
                {t(option === "default" ? "Xareable (platform API)" : "OpenAI API (your own key)")}
              </Choice>
            ))}
          </div>
        )}
        {provider === "openai" && (
          <FormField label={t("OpenAI API key")} htmlFor="generation-openai-key" hint={t("OpenAI bills API usage to the OpenAI account that owns the key.")}>
            <Input id="generation-openai-key" type="password" autoComplete="off" spellCheck={false} disabled={saving}
              value={keyInput} onChange={(event) => setKeyInput(event.target.value)} />
          </FormField>
        )}
        <SettingsActions note={allowsOpenAI && settings.has_openai_key && t("An OpenAI API key is saved.")}>
          {settings.providers.length > 0 && <SaveButton pending={saving} disabled={!canSave}>{t("Save generation settings")}</SaveButton>}
          {settings.has_openai_key && (
            <Button type="button" variant="ghost" disabled={saving} onClick={() => void updateSettings("DELETE")}>{t("Remove saved key")}</Button>
          )}
        </SettingsActions>
      </>}
    </SettingsSection>
  );
}
