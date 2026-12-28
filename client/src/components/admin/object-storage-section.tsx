import { useState } from "react";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { KeyField } from "@/components/ui/key-field";
import { SaveButton } from "@/components/ui/save-button";
import { SettingsActions, SettingsSection } from "@/components/ui/settings-panel";
import { LoadingState } from "@/components/ui/spinner";
import { useAdminMutation } from "@/hooks/admin/use-admin-mutation";
import { useTranslation } from "@/hooks/useTranslation";
import { apiRequest } from "@/lib/queryClient";

type StorageStatus = {
  enabled: boolean;
  fields: {
    key: string;
    configured: boolean;
    /** A value from `env` always wins over the one saved here. */
    source: "env" | "database" | "unset";
    preview: string;
  }[];
};

const fields: { key: string; label: string; secret?: boolean; placeholder: string; hint?: string }[] = [
  { key: "r2_account_id", label: "Account ID", placeholder: "2f6b31…", hint: "Cloudflare account ID, visible in the dashboard address." },
  { key: "r2_access_key_id", label: "Access Key ID", secret: true, placeholder: "R2 → Manage API Tokens" },
  { key: "r2_secret_access_key", label: "Secret Access Key", secret: true, placeholder: "Shown only once when the token is created" },
  { key: "r2_bucket", label: "Bucket", placeholder: "xareable-assets" },
  {
    key: "r2_public_base_url", label: "Public address", placeholder: "https://cdn.xareable.com",
    hint: "Custom domain connected to the bucket, without a slash at the end. Do not use the r2.dev address.",
  },
];

/** Cloudflare R2 credentials. Saving takes effect at once, without a new release. */
export function ObjectStorageSection() {
  const { t } = useTranslation();
  const [inputs, setInputs] = useState<Record<string, string>>({});
  useUnsavedChanges(Object.values(inputs).some(Boolean));
  const { data, isLoading } = useQuery<StorageStatus>({
    queryKey: ["admin", "storage-settings"],
    queryFn: () => apiRequest("GET", "/api/admin/storage-settings").then(response => response.json()),
  });
  const save = useAdminMutation<Record<string, string>, StorageStatus>({
    request: patch => ["PATCH", "/api/admin/storage-settings", patch],
    refresh: [["admin", "storage-settings"]],
    success: result => ({
      title: t(result.enabled ? "File storage saved. R2 is active." : "Saved, but R2 is still inactive: some fields are missing."),
    }),
    failure: "Failed to save the file storage settings",
    onSuccess: () => setInputs({}),
  });
  const saved = new Map(data?.fields.map(field => [field.key, field]));
  const patch = Object.fromEntries(Object.entries(inputs).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value));

  return (
    <SettingsSection title={t("File storage (Cloudflare R2)")}
      description={t("Where images, logos and reference photos are stored. With any of the five fields missing, files keep going to Supabase.")}
      badge={data && (data.enabled
        ? <Badge variant="success" data-testid="badge-r2-active">{t("Active")}</Badge>
        : <Badge variant="secondary" data-testid="badge-r2-inactive">{t("Using Supabase")}</Badge>)}
      onSubmit={() => save.mutate(patch)}>
      {isLoading ? <LoadingState /> : <>
        {fields.map(({ key, label, secret = false, placeholder, hint }) => {
          const state = saved.get(key);
          const testName = key.replace(/_/g, "-");
          return (
            <KeyField key={key} id={`storage-${key}`} label={t(label)} secret={secret} placeholder={t(placeholder)} hint={hint && t(hint)}
              value={inputs[key] ?? ""} onChange={value => setInputs(current => ({ ...current, [key]: value }))}
              current={state?.configured ? state.preview : null} clearing={save.isPending}
              badge={state?.source === "env" && <Badge variant="outline">{t("Set on the server, which wins over this field")}</Badge>}
              onClear={state?.source === "database" ? () => save.mutate({ [key]: "" }) : undefined}
              testId={`input-${testName}`} clearTestId={`button-clear-${testName}`} />
          );
        })}
        <SettingsActions>
          <SaveButton pending={save.isPending} disabled={!Object.keys(patch).length} data-testid="button-save-object-storage">{t("Save storage")}</SaveButton>
        </SettingsActions>
      </>}
    </SettingsSection>
  );
}
