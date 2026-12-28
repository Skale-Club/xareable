import { useState } from "react";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { useQuery } from "@tanstack/react-query";
import { FormField, SettingRow } from "@/components/ui/form-field";
import { KeyField } from "@/components/ui/key-field";
import { OptionSelect } from "@/components/ui/option-select";
import { Switch } from "@/components/ui/switch";
import { useEdits } from "@/hooks/use-edits";
import { useTranslation } from "@/hooks/useTranslation";
import { queryClient } from "@/lib/queryClient";
import { GHL_STANDARD_MAPPING_PREFIX, type AdminGHLStatus, type GHLCustomField } from "@shared/schema";
import { LoadError } from "../load-error";
import { TextSetting } from "../text-setting";
import { IntegrationSection } from "./integration-section";

const endpoint = "/api/admin/ghl";
const fieldsEndpoint = "/api/admin/ghl/custom-fields";
const NOT_MAPPED = "none";

const sourceFields = [
  { key: "full_name", label: "Full Name" },
  { key: "email", label: "Email" },
  { key: "phone", label: "Phone" },
  { key: "company_name", label: "Company Name" },
  { key: "company_type", label: "Company Type" },
  { key: "tag", label: "Tag" },
];

const standardFields = [
  { key: "name", label: "Name" },
  { key: "firstName", label: "First Name" },
  { key: "lastName", label: "Last Name" },
  { key: "email", label: "Email" },
  { key: "phone", label: "Phone" },
];

function customOptions(fields: readonly GHLCustomField[], group: string) {
  const byKey = new Map<string, { value: string; label: string; group: string }>();
  for (const field of fields) {
    const value = String(field.key || field.id || "").trim();
    const name = String(field.name || value).trim();
    if (value) byKey.set(value, { value, label: name === value ? name : `${name} (${value})`, group });
  }
  return Array.from(byKey.values()).sort((a, b) => a.label.localeCompare(b.label));
}

export function GhlSection() {
  const { t } = useTranslation();
  const [apiKey, setApiKey] = useState("");
  useUnsavedChanges(!!apiKey);
  const { data } = useQuery<AdminGHLStatus>({ queryKey: [endpoint] });
  const fields = useQuery<{ customFields?: GHLCustomField[] }>({ queryKey: [fieldsEndpoint], enabled: Boolean(data?.configured) });
  const form = useEdits<AdminGHLStatus>(data);
  const mappings = form.value.custom_field_mappings ?? {};
  const location = form.value.location_id?.trim();
  const custom = customOptions(fields.data?.customFields ?? [], t("Custom Fields"));
  const options = [
    { value: NOT_MAPPED, label: t("Not mapped") },
    ...standardFields.map(field => ({ value: `${GHL_STANDARD_MAPPING_PREFIX}${field.key}`, label: t(field.label), group: t("Standard Fields") })),
    ...custom,
  ];

  return (
    <IntegrationSection id="ghl" title="GoHighLevel" description="Sync leads and contacts with your GHL account." endpoint={endpoint} method="PATCH"
      saved={data} missing={!location && t("Enter a Location ID before testing the connection.")}
      testBody={{ api_key: apiKey.trim() || undefined, location_id: location || undefined }}
      body={{
        ...(apiKey.trim() && { api_key: apiKey.trim() }),
        ...(location && { location_id: location }),
        custom_field_mappings: Object.fromEntries(sourceFields.flatMap(({ key }) => mappings[key]?.trim() ? [[key, mappings[key].trim()]] : [])),
        sync_on_signup: Boolean(form.value.sync_on_signup),
      }}
      onSaved={() => { setApiKey(""); form.reset(); void queryClient.invalidateQueries({ queryKey: [fieldsEndpoint] }); }}>
      <div className="grid gap-x-4 gap-y-field md:grid-cols-2">
        <KeyField id="ghl-api-key" label={t("API Key")} value={apiKey} onChange={setApiKey} current={data?.api_key_masked}
          hint={!data?.api_key_masked && t("Find this in GHL under Settings > API Key")} />
        <TextSetting id="ghl-location-id" label={t("Location ID")} hint={t("Found in GHL URL or Settings > General")}
          value={form.value.location_id} onChange={value => form.set("location_id", value)} />
      </div>
      <SettingRow label={t("Sync new signups to GHL (tagged \"xareable\")")} htmlFor="ghl-sync-on-signup"
        hint={t("When enabled, every new Xareable user is automatically created as a contact in your GoHighLevel location, tagged \"xareable\". Use this tag to trigger campaigns or workflows inside GHL.")}>
        <Switch id="ghl-sync-on-signup" checked={Boolean(form.value.sync_on_signup)} disabled={!data?.configured}
          onCheckedChange={next => form.set("sync_on_signup", next)} />
      </SettingRow>
      <fieldset className="space-y-field">
        <legend className="text-sm font-semibold">{t("Custom Field Mapping")}</legend>
        {!data?.configured ? <p className="text-sm text-muted-foreground">{t("Save API key and Location ID first to load custom fields.")}</p>
          : fields.error ? <LoadError title={t("Failed to load custom fields")} error={fields.error} />
          : <>
            {fields.isSuccess && custom.length === 0 && (
              <p className="text-sm text-muted-foreground">
                {t("No custom fields found in your GHL location. Create custom fields in GHL first, then save your settings to reload the mapping list.")}
              </p>
            )}
            <div className="grid gap-x-4 gap-y-field sm:grid-cols-2">
              {sourceFields.map(({ key, label }) => (
                <FormField key={key} label={t(label)} htmlFor={`ghl-map-${key}`}>
                  <OptionSelect id={`ghl-map-${key}`} value={mappings[key] || NOT_MAPPED} disabled={fields.isFetching}
                    options={mappings[key] && !options.some(option => option.value === mappings[key]) ? [...options, { value: mappings[key], label: mappings[key] }] : options}
                    onChange={next => form.set("custom_field_mappings", { ...mappings, [key]: next === NOT_MAPPED ? "" : next })} />
                </FormField>
              ))}
            </div>
          </>}
      </fieldset>
    </IntegrationSection>
  );
}
