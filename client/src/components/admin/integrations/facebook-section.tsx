import { useState } from "react";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { useQuery } from "@tanstack/react-query";
import { KeyField } from "@/components/ui/key-field";
import { useEdits } from "@/hooks/use-edits";
import { useTranslation } from "@/hooks/useTranslation";
import type { AdminFacebookDatasetStatus } from "@shared/schema";
import { TextSetting } from "../text-setting";
import { IntegrationSection } from "./integration-section";

const endpoint = "/api/admin/facebook-dataset";

export function FacebookSection() {
  const { t } = useTranslation();
  const [token, setToken] = useState("");
  useUnsavedChanges(!!token);
  const { data } = useQuery<AdminFacebookDatasetStatus>({ queryKey: [endpoint] });
  const form = useEdits<AdminFacebookDatasetStatus>(data);
  const datasetId = form.value.dataset_id?.trim();
  const testCode = form.value.test_event_code?.trim();
  const credentials = { ...(datasetId && { dataset_id: datasetId }), ...(token.trim() && { access_token: token.trim() }) };

  return (
    <IntegrationSection id="facebook" title="Facebook Dataset" description="Send server-side conversion events to Meta." endpoint={endpoint}
      saved={data} missing={!datasetId && t("Enter a Dataset ID before testing the connection.")}
      body={{ ...credentials, test_event_code: testCode || null }} testBody={{ ...credentials, test_event_code: testCode || undefined }}
      onSaved={() => { setToken(""); form.reset(); }}>
      <div className="grid gap-x-4 gap-y-field md:grid-cols-2">
        <TextSetting id="facebook-dataset-id" label={t("Dataset ID")} value={form.value.dataset_id} onChange={value => form.set("dataset_id", value)} />
        <KeyField id="facebook-access-token" label={t("Access Token")} value={token} onChange={setToken} current={data?.access_token_masked} />
        <TextSetting id="facebook-test-event-code" label={t("Test Event Code (optional)")} value={form.value.test_event_code}
          onChange={value => form.set("test_event_code", value)} />
      </div>
    </IntegrationSection>
  );
}
