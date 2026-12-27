import { useQuery } from "@tanstack/react-query";
import { PageLoader } from "@/components/page-loader";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { PageHeader } from "@/components/ui/page";
import { SaveBar } from "@/components/ui/save-bar";
import { SettingsPanel, SettingsSection } from "@/components/ui/settings-panel";
import { useAdminMutation } from "@/hooks/admin/use-admin-mutation";
import { useEdits } from "@/hooks/use-edits";
import { useTranslation } from "@/hooks/useTranslation";
import { adminFetch } from "@/lib/admin";
import type { MarkupSettings } from "@shared/schema";
import { LoadError } from "./load-error";

const endpoint = "/api/admin/markup-settings";

const tokenPrices = [
  { label: "Text input", cost: "textInputCostPerMillion", sell: "textInputSellPerMillion" },
  { label: "Text output", cost: "textOutputCostPerMillion", sell: "textOutputSellPerMillion" },
  { label: "Image input", cost: "imageInputCostPerMillion", sell: "imageInputSellPerMillion" },
  { label: "Image output", cost: "imageOutputCostPerMillion", sell: "imageOutputSellPerMillion" },
] as const;

const rechargeAmounts = [
  { field: "minRechargeMicros", label: "Minimum Top-Up (USD)", min: 1 },
  { field: "defaultAutoRechargeThresholdMicros", label: "Default Threshold (USD)", min: 0 },
  { field: "defaultAutoRechargeAmountMicros", label: "Default Auto Top-Up (USD)", min: 0 },
] as const;

export function PricingTab() {
  const { t } = useTranslation();
  const { data, isLoading, error } = useQuery<MarkupSettings>({ queryKey: [endpoint], queryFn: () => adminFetch(endpoint) });
  const form = useEdits<MarkupSettings>(data);
  const save = useAdminMutation<MarkupSettings>({
    request: body => ["PATCH", endpoint, body],
    refresh: [[endpoint]],
    success: "Pricing settings updated",
    failure: "Failed to update pricing",
    onSuccess: form.reset,
  });

  if (isLoading) return <PageLoader />;
  if (!data) return <LoadError title={t("Pricing settings failed to load")} error={error} />;

  return (
    <>
      <PageHeader title={t("Pricing")} />
      <SettingsPanel>
        <SettingsSection title={t("Token Pricing")} description={t("Set raw provider cost and customer sell price per 1M tokens.")}>
          {tokenPrices.map(({ label, cost, sell }) => (
            <fieldset key={label} className="space-y-label">
              <legend className="mb-label text-sm font-semibold">{t(label)}</legend>
              <div className="grid grid-cols-2 gap-4">
                {([[cost, "Cost"], [sell, "Price"]] as const).map(([field, name]) => (
                  <FormField key={field} label={<span className="text-muted-foreground">{t(name)}</span>} htmlFor={field}>
                    <MoneyInput id={field} step="0.001" value={form.value[field]} onChange={event => form.set(field, Number(event.target.value))} />
                  </FormField>
                ))}
              </div>
            </fieldset>
          ))}
        </SettingsSection>

        <SettingsSection title={t("Affiliates")} description={t("Gross profit per event is calculated from sell price minus raw provider cost.")}>
          <FormField label={t("Default Affiliate Commission %")} htmlFor="defaultAffiliateCommissionPercent" className="sm:max-w-xs">
            <Input id="defaultAffiliateCommissionPercent" type="number" min={0} max={100} step="0.1" value={form.value.defaultAffiliateCommissionPercent}
              onChange={event => form.set("defaultAffiliateCommissionPercent", Number(event.target.value))} />
          </FormField>
        </SettingsSection>

        <SettingsSection title={t("Recharge Defaults")} description={t("Minimum purchase and suggested auto-recharge defaults.")}
          className="grid gap-x-4 gap-y-field space-y-0 sm:grid-cols-3">
          {rechargeAmounts.map(({ field, label, min }) => (
            <FormField key={field} label={t(label)} htmlFor={field}>
              <MoneyInput id={field} min={min} value={form.value[field] / 1_000_000}
                onChange={event => form.set(field, Math.round(Number(event.target.value) * 1_000_000))} />
            </FormField>
          ))}
        </SettingsSection>
      </SettingsPanel>
      <SaveBar dirty={form.dirty} pending={save.isPending} onDiscard={form.reset} onSave={() => save.mutate(form.value)} />
    </>
  );
}
