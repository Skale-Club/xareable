import { useState } from "react";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { useQuery } from "@tanstack/react-query";
import { KeyField } from "@/components/ui/key-field";
import { useEdits } from "@/hooks/use-edits";
import { useTranslation } from "@/hooks/useTranslation";
import type { AdminGA4Status } from "@shared/schema";
import { TextSetting } from "../text-setting";
import { IntegrationSection } from "./integration-section";

const endpoint = "/api/admin/ga4";

export function Ga4Section() {
  const { t } = useTranslation();
  const [secret, setSecret] = useState("");
  useUnsavedChanges(!!secret);
  const { data } = useQuery<AdminGA4Status>({ queryKey: [endpoint] });
  const form = useEdits<AdminGA4Status>(data);
  const measurementId = form.value.measurement_id?.trim();
  const credentials = { ...(measurementId && { measurement_id: measurementId }), ...(secret.trim() && { api_secret: secret.trim() }) };

  return (
    <IntegrationSection id="ga4" title="Google Analytics 4" description="Server-side event tracking with Measurement Protocol." endpoint={endpoint}
      saved={data} missing={!measurementId && t("Enter a Measurement ID before testing the connection.")} body={credentials} testBody={credentials}
      onSaved={() => { setSecret(""); form.reset(); }}>
      <div className="grid gap-x-4 gap-y-field md:grid-cols-2">
        <TextSetting id="ga4-measurement-id" label={t("Measurement ID")} placeholder="G-XXXXXXXXXX"
          value={form.value.measurement_id} onChange={value => form.set("measurement_id", value)} />
        <KeyField id="ga4-api-secret" label={t("API Secret")} value={secret} onChange={setSecret} current={data?.api_secret_masked} />
      </div>
    </IntegrationSection>
  );
}
