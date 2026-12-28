import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SettingRow } from "@/components/ui/form-field";
import { SaveButton } from "@/components/ui/save-button";
import { SettingsActions, SettingsSection } from "@/components/ui/settings-panel";
import { LoadingState, Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { useAdminMutation } from "@/hooks/admin/use-admin-mutation";
import { useTranslation } from "@/hooks/useTranslation";

/** An outside service: its credentials, a connection test, and a switch that only turns on after the test passes. */
export function IntegrationSection({ id, title, description, endpoint, method = "PUT", saved, body, testBody, missing, onSaved, children }: {
  id: string;
  title: string;
  description: string;
  endpoint: string;
  method?: "PUT" | "PATCH";
  saved?: { enabled: boolean; configured: boolean; connection_status: string };
  body: Record<string, unknown>;
  testBody: Record<string, unknown>;
  /** What is still needed before testing. */
  missing?: string | false;
  onSaved: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [turnedOn, setTurnedOn] = useState<boolean | null>(null);
  const [tested, setTested] = useState<"connected" | "error" | null>(null);
  const enabled = turnedOn ?? saved?.enabled ?? false;
  const configured = saved?.configured ?? false;
  const connected = (tested ?? saved?.connection_status) === "connected";

  const test = useAdminMutation<void>({
    request: () => ["POST", `${endpoint}/test`, testBody],
    success: "Connection successful",
    failure: "Connection failed",
  });
  const save = useAdminMutation<void>({
    request: () => [method, endpoint, { enabled, ...body }],
    refresh: [[endpoint], ["/api/admin/integrations/status"]],
    success: "Integration saved",
    failure: "Failed to save",
    onSuccess: () => { setTurnedOn(null); setTested(null); onSaved(); },
  });
  const busy = test.isPending || save.isPending;

  function submit() {
    if (enabled && (missing || !connected)) {
      toast({ title: t("Test connection first"), description: missing || t("Please test the connection before enabling the integration."), variant: "destructive" });
      return;
    }
    save.mutate();
  }

  return (
    <SettingsSection title={title} description={t(description)} onSubmit={submit} testId={`integration-${id}`}
      badge={saved && (!configured ? <Badge variant="outline">{t("Not Configured")}</Badge>
        : enabled && connected ? <Badge variant="success">{t("Active")}</Badge>
        : connected || !enabled ? <Badge variant="secondary">{t("Configured, turned off")}</Badge>
        : <Badge variant="warning">{t("Test the connection")}</Badge>)}>
      {!saved ? <LoadingState /> : <>
        <SettingRow label={t("Use this integration")} htmlFor={`${id}-enabled`} hint={!configured && t("Save the credentials first")}>
          <Switch id={`${id}-enabled`} checked={enabled} disabled={busy || !configured} onCheckedChange={setTurnedOn} />
        </SettingRow>
        {children}
        <SettingsActions note={missing}>
          <SaveButton pending={save.isPending} disabled={busy}>{t("Save")}</SaveButton>
          <Button type="button" variant="outline" disabled={busy || Boolean(missing)}
            onClick={() => test.mutate(undefined, { onSuccess: () => setTested("connected"), onError: () => setTested("error") })}>
            {test.isPending && <Spinner />}{t("Test Connection")}
          </Button>
        </SettingsActions>
      </>}
    </SettingsSection>
  );
}
