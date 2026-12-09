import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { generationProviderSettingsSchema, type GenerationProviderSettings } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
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

  const provider = providerDraft ?? settings?.provider ?? "default";
  const enteringOpenAIKey = provider === "openai" && keyInput.trim().length > 0;
  const needsOpenAIKey = provider === "openai" && !settings?.has_openai_key && !enteringOpenAIKey;
  const canSave = !!settings?.available && !saving && !needsOpenAIKey &&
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
          ? t("OpenAI key removed. Xareable is now selected.")
          : t("AI generation settings saved."),
      });
    } catch {
      toast({ title: t("Could not update AI generation settings."), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canSave) void updateSettings("PUT");
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t("AI generation")}</CardTitle>
        <CardDescription>{t("Choose the generation provider for your account.")}</CardDescription>
      </CardHeader>
      <CardContent>
        {isError ? (
          <div className="flex flex-wrap items-center gap-3" role="alert">
            <p className="text-sm">{t("Could not load AI generation settings.")}</p>
            <Button type="button" variant="outline" onClick={() => void refetch()}>{t("Try again")}</Button>
          </div>
        ) : !settings ? (
          <p className="text-sm text-muted-foreground" role="status">{t("Loading AI generation settings…")}</p>
        ) : (
          <form className="space-y-4" onSubmit={handleSubmit}>
            {!settings.available && (
              <p className="text-sm text-muted-foreground" role="status">
                {t("OpenAI API settings are unavailable right now.")}
              </p>
            )}
            <RadioGroup
              aria-label={t("Generation provider")}
              value={provider}
              onValueChange={(value) => {
                if (value === "default" || value === "openai") setProviderDraft(value);
                if (value === "default") setKeyInput("");
              }}
              disabled={!settings.available || saving}
              className="gap-3"
            >
              <div className="flex items-center gap-2">
                <RadioGroupItem id="generation-default" value="default" />
                <Label htmlFor="generation-default">{t("Xareable (default)")}</Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem id="generation-openai" value="openai" />
                <Label htmlFor="generation-openai">{t("OpenAI API (your own key)")}</Label>
              </div>
            </RadioGroup>
            {provider === "openai" && (
              <div className="space-y-2">
                <Label htmlFor="generation-openai-key">{t("OpenAI API key")}</Label>
                <Input
                  id="generation-openai-key"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={!settings.available || saving}
                  value={keyInput}
                  onChange={(event) => setKeyInput(event.target.value)}
                  aria-describedby="generation-openai-key-help"
                />
                <p id="generation-openai-key-help" className="text-sm text-muted-foreground">
                  {t("OpenAI bills API usage to the OpenAI account that owns the key.")}
                </p>
              </div>
            )}
            {settings.has_openai_key && (
              <p className="text-sm text-muted-foreground">{t("An OpenAI API key is saved.")}</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={!canSave}>{t("Save generation settings")}</Button>
              {settings.has_openai_key && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={() => void updateSettings("DELETE")}
                >
                  {t("Remove key and use Xareable")}
                </Button>
              )}
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
