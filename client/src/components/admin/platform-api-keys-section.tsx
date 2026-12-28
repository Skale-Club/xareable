import { useState } from "react";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { useQuery } from "@tanstack/react-query";
import { KeyField } from "@/components/ui/key-field";
import { SaveButton } from "@/components/ui/save-button";
import { SettingsActions, SettingsSection } from "@/components/ui/settings-panel";
import { LoadingState } from "@/components/ui/spinner";
import { useAdminMutation } from "@/hooks/admin/use-admin-mutation";
import { useTranslation } from "@/hooks/useTranslation";
import { apiRequest } from "@/lib/queryClient";

type ApiKeysStatus = {
  gemini_configured: boolean;
  openai_configured: boolean;
  gemini_preview: string;
  openai_preview: string;
};

type ApiKeysPatch = { gemini_api_key?: string; openai_api_key?: string };

/** Keys used by regular customers. The server never returns a full key, only a short preview. */
export function PlatformApiKeysSection() {
  const { t } = useTranslation();
  const [gemini, setGemini] = useState("");
  const [openai, setOpenai] = useState("");
  useUnsavedChanges(Boolean(gemini || openai));
  const { data, isLoading } = useQuery<ApiKeysStatus>({
    queryKey: ["admin", "api-keys"],
    queryFn: () => apiRequest("GET", "/api/admin/api-keys").then(response => response.json()),
  });
  const save = useAdminMutation<ApiKeysPatch>({
    request: patch => ["PATCH", "/api/admin/api-keys", patch],
    refresh: [["admin", "api-keys"]],
    success: "API keys saved",
    failure: "Failed to save API keys",
    onSuccess: () => { setGemini(""); setOpenai(""); },
  });
  const patch: ApiKeysPatch = {
    ...(gemini.trim() && { gemini_api_key: gemini.trim() }),
    ...(openai.trim() && { openai_api_key: openai.trim() }),
  };

  return (
    <SettingsSection title={t("Platform API Keys")}
      description={t("Default keys used by regular users. Affiliates keep using the keys saved in their own settings.")}
      onSubmit={() => save.mutate(patch)}>
      {isLoading ? <LoadingState /> : <>
        <KeyField id="platform-gemini-key" label="Gemini API Key" placeholder="AIza…" value={gemini} onChange={setGemini}
          current={data?.gemini_configured ? data.gemini_preview : null} clearing={save.isPending}
          onClear={() => save.mutate({ gemini_api_key: "" })}
          testId="input-platform-gemini-key" clearTestId="button-clear-platform-gemini-key" />
        <KeyField id="platform-openai-key" label="OpenAI API Key" placeholder="sk-…" value={openai} onChange={setOpenai}
          current={data?.openai_configured ? data.openai_preview : null} clearing={save.isPending}
          onClear={() => save.mutate({ openai_api_key: "" })}
          testId="input-platform-openai-key" clearTestId="button-clear-platform-openai-key" />
        <SettingsActions>
          <SaveButton pending={save.isPending} disabled={!Object.keys(patch).length} data-testid="button-save-platform-api-keys">{t("Save keys")}</SaveButton>
        </SettingsActions>
      </>}
    </SettingsSection>
  );
}
