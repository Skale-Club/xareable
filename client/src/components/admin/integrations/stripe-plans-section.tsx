import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { SaveButton } from "@/components/ui/save-button";
import { SettingsSection } from "@/components/ui/settings-panel";
import { LoadingState } from "@/components/ui/spinner";
import { useAdminMutation } from "@/hooks/admin/use-admin-mutation";
import { useEdits } from "@/hooks/use-edits";
import { useTranslation } from "@/hooks/useTranslation";
import type { BillingPlan } from "@shared/schema";
import { LoadError } from "../load-error";
import { TextSetting } from "../text-setting";

const endpoint = "/api/admin/billing/plans";

function PlanForm({ plan }: { plan: BillingPlan }) {
  const { t } = useTranslation();
  const form = useEdits<BillingPlan>(plan);
  const save = useAdminMutation<void>({
    request: () => ["PATCH", `${endpoint}/${encodeURIComponent(plan.plan_key)}`, {
      stripe_price_id: form.value.stripe_price_id?.trim() || null,
      stripe_product_id: form.value.stripe_product_id?.trim() || null,
    }],
    refresh: [[endpoint]],
    success: "Billing plan updated",
    failure: "Failed to save",
    onSuccess: form.reset,
  });
  return (
    <form className="space-y-field rounded-xl border p-4 sm:p-5" onSubmit={event => { event.preventDefault(); save.mutate(); }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{plan.display_name} <span className="font-normal text-muted-foreground">{plan.plan_key}</span></h3>
        <Badge variant={plan.active ? "success" : "secondary"}>{t(plan.active ? "Active" : "Inactive")}</Badge>
      </div>
      <div className="grid gap-x-4 gap-y-field sm:grid-cols-2">
        <TextSetting label={t("Stripe Price ID")} placeholder="price_…" value={form.value.stripe_price_id} onChange={value => form.set("stripe_price_id", value)} />
        <TextSetting label={t("Stripe Product ID")} placeholder="prod_…" value={form.value.stripe_product_id} onChange={value => form.set("stripe_product_id", value)} />
      </div>
      <SaveButton pending={save.isPending} disabled={!form.dirty}>{t("Save")}</SaveButton>
    </form>
  );
}

export function StripePlansSection() {
  const { t } = useTranslation();
  const { data, isLoading, error } = useQuery<{ plans: BillingPlan[] }>({ queryKey: [endpoint] });
  const plans = (data?.plans ?? []).filter(plan => plan.plan_key.toLowerCase() !== "free");
  return (
    <SettingsSection title={t("Stripe Billing Plans")} description={t("Set Stripe product and price IDs for each billing plan without changing code.")}
      className="space-y-4">
      {isLoading ? <LoadingState /> : error ? <LoadError title={t("Failed to load billing plans")} error={error} />
        : plans.length ? plans.map(plan => <PlanForm key={plan.id} plan={plan} />)
        : <p className="text-sm text-muted-foreground">{t("No paid billing plans found.")}</p>}
    </SettingsSection>
  );
}
