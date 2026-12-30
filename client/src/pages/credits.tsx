import { cn } from "@/lib/utils";
import { StatCard } from "@/components/ui/stat-card";
import { Choice } from "@/components/ui/choice";
import { FormField, SettingRow } from "@/components/ui/form-field";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Page, PageHeader, Section } from "@/components/ui/page";
import { SaveButton } from "@/components/ui/save-button";
import { SettingsPanel, SettingsSection, SettingsActions } from "@/components/ui/settings-panel";
import { DetailList } from "@/components/ui/detail-list";
import { MoneyInput } from "@/components/ui/money-input";
import { Spinner } from "@/components/ui/spinner";
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { useAuth } from "@/lib/auth";
import { useCheckoutReturn } from "@/hooks/use-checkout-return";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Banknote, BarChart3, CircleAlert, Receipt, Settings2 } from "lucide-react";
import { PageLoader } from "@/components/page-loader";
import type {
  BillingLedgerResponse,
  BillingMeResponse,
  BillingOverviewResponse,
  BillingResourceUsageResponse,
  BillingSpendingControls,
} from "@shared/schema";

const liveBillingQueryOptions = {
  staleTime: 0,
  refetchOnMount: "always" as const,
  refetchOnWindowFocus: true,
};

function formatMicros(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(2)}`;
}

function formatEntryType(type: string): string {
  return type.replace(/_/g, " ");
}

function formatSubscriptionStatus(status: string | null | undefined): string {
  if (!status) {
    return "none";
  }
  return status.replace(/_/g, " ");
}

function isFreeBillingAccount(payload: BillingMeResponse | undefined): boolean {
  if (!payload) {
    return false;
  }

  const paidStatuses = new Set(["active", "trialing", "past_due", "incomplete"]);
  const hasPaidSubscription = paidStatuses.has(String(payload.profile.subscription_status || "none").toLowerCase());
  const planKey = String(payload.plan?.plan_key || "").toLowerCase();
  const displayName = String(payload.plan?.display_name || "").toLowerCase();
  return !hasPaidSubscription || planKey === "free" || displayName === "free";
}

function microsToCurrencyInput(micros: number | null | undefined): string {
  if (!micros || micros <= 0) {
    return "";
  }
  return (micros / 1_000_000).toFixed(2);
}

function currencyInputToMicros(value: string): number | null {
  const normalized = value.trim().replace(",", ".");
  if (!normalized) {
    return null;
  }
  const numeric = Number(normalized);
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized) || !Number.isSafeInteger(Math.round(numeric * 1_000_000))) {
    return null;
  }
  return Math.round(numeric * 1_000_000);
}

function controlsPayloadFromInputs(params: {
  alertInput: string;
  budgetInput: string;
  budgetEnabled: boolean;
}): BillingSpendingControls | null {
  const alertMicros = currencyInputToMicros(params.alertInput);
  const budgetMicros = currencyInputToMicros(params.budgetInput);

  if (params.alertInput.trim() && alertMicros === null) {
    return null;
  }

  if (params.budgetEnabled && !budgetMicros) {
    return null;
  }

  return {
    usage_alert_micros: alertMicros,
    usage_budget_micros: params.budgetEnabled ? budgetMicros : null,
    usage_budget_enabled: params.budgetEnabled && (budgetMicros ?? 0) > 0,
    alert_reached: false,
    budget_reached: false,
    budget_remaining_micros: null,
  };
}

export default function CreditsPage() {
  const { profile: authProfile } = useAuth();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { t, language } = useTranslation();

  const [manageOpen, setManageOpen] = useState(false);
  const [purchaseOpen, setPurchaseOpen] = useState(false);
  const [alertInput, setAlertInput] = useState("");
  const [budgetInput, setBudgetInput] = useState("");
  const [budgetEnabled, setBudgetEnabled] = useState(false);
  const [selectedPackMicros, setSelectedPackMicros] = useState<string>("100000000");
  const checkout = useCheckoutReturn();
  const unresolved = checkout.status === "pending" || checkout.status === "unknown";
  const retryBilling = () => queryClient.invalidateQueries({ predicate: q => String(q.queryKey[0]).startsWith("/api/billing/") });

  const { data: billingData, isLoading: loadingBilling, error: billingError } = useQuery<BillingMeResponse>({
    queryKey: ["/api/billing/me"],
    ...liveBillingQueryOptions,
  });

  const { data: overviewData, isLoading: loadingOverview, error: overviewError } = useQuery<BillingOverviewResponse>({
    queryKey: ["/api/billing/overview"],
    ...liveBillingQueryOptions,
  });

  const usageQueriesEnabled = Boolean(billingData) && !isFreeBillingAccount(billingData);
  const controlsDirty = manageOpen && !!overviewData && (
    alertInput !== microsToCurrencyInput(overviewData.controls.usage_alert_micros) ||
    budgetInput !== microsToCurrencyInput(overviewData.controls.usage_budget_micros) ||
    budgetEnabled !== overviewData.controls.usage_budget_enabled);
  const discardControls = useUnsavedChanges(controlsDirty);

  const { data: resourceData, isLoading: loadingResources, error: resourceError } = useQuery<BillingResourceUsageResponse>({
    queryKey: ["/api/billing/resource-usage"],
    enabled: usageQueriesEnabled,
    ...liveBillingQueryOptions,
  });

  const { data: ledgerData, isLoading: loadingLedger, error: ledgerError } = useQuery<BillingLedgerResponse>({
    queryKey: ["/api/billing/ledger"],
    enabled: usageQueriesEnabled,
    ...liveBillingQueryOptions,
  });

  useEffect(() => {
    if (!overviewData || manageOpen) {
      return;
    }

    setAlertInput(microsToCurrencyInput(overviewData.controls.usage_alert_micros));
    setBudgetInput(microsToCurrencyInput(overviewData.controls.usage_budget_micros));
    setBudgetEnabled(overviewData.controls.usage_budget_enabled);

    const hasSelectedOption = overviewData.credit_pack_options_micros.includes(Number(selectedPackMicros));
    if (!hasSelectedOption) {
      if (overviewData.credit_pack_options_micros.length > 0) {
        setSelectedPackMicros(String(overviewData.credit_pack_options_micros[0]));
      } else {
        setSelectedPackMicros("");
      }
    }
  }, [overviewData, selectedPackMicros, manageOpen]);

  const subscribeMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/billing/subscribe", {});
      return res.json() as Promise<{ url: string }>;
    },
    onSuccess: ({ url }) => {
      window.location.href = url;
    },
    onError: (error: Error) => {
      toast({ title: t("Subscription failed"), description: error.message, variant: "destructive" });
    },
  });

  const portalMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/billing/portal", {});
      return res.json() as Promise<{ url: string }>;
    },
    onSuccess: ({ url }) => {
      window.location.href = url;
    },
    onError: (error: Error) => {
      toast({ title: t("Portal unavailable"), description: error.message, variant: "destructive" });
    },
  });

  const controlsMutation = useMutation({
    mutationFn: async (payload: { usage_alert_micros: number | null; usage_budget_micros: number | null; usage_budget_enabled: boolean }) => {
      const res = await apiRequest("PATCH", "/api/billing/controls", payload);
      return res.json() as Promise<BillingSpendingControls>;
    },
    onSuccess: () => {
      setManageOpen(false);
      toast({ title: t("Spending controls updated") });
      void queryClient.invalidateQueries({ queryKey: ["/api/billing/overview"], exact: true });
      void queryClient.invalidateQueries({ queryKey: ["/api/billing/me"], exact: true });
    },
    onError: (error: Error) => {
      toast({ title: t("Failed to update controls"), description: error.message, variant: "destructive" });
    },
  });

  const purchasePackMutation = useMutation({
    mutationFn: async (amountMicros: number) => {
      const res = await apiRequest("POST", "/api/billing/credit-packs/purchase", { amountMicros });
      return res.json() as Promise<{ url: string }>;
    },
    onSuccess: ({ url }) => {
      setPurchaseOpen(false);
      window.location.href = url;
    },
    onError: (error: Error) => {
      toast({ title: t("Purchase failed"), description: error.message, variant: "destructive" });
    },
  });

  const statusLabel = useMemo(() => {
    return formatSubscriptionStatus(billingData?.profile.subscription_status);
  }, [billingData?.profile.subscription_status]);

  const hasPaidSubscription = useMemo(() => {
    const paidStatuses = new Set(["active", "trialing", "past_due", "incomplete"]);
    return paidStatuses.has(String(billingData?.profile.subscription_status || "none").toLowerCase());
  }, [billingData?.profile.subscription_status]);

  const isFreePlan = useMemo(() => {
    const planKey = String(billingData?.plan?.plan_key || "").toLowerCase();
    const displayName = String(billingData?.plan?.display_name || "").toLowerCase();
    return !hasPaidSubscription || planKey === "free" || displayName === "free";
  }, [billingData?.plan?.display_name, billingData?.plan?.plan_key, hasPaidSubscription]);

  const accountType = useMemo(() => {
    if (authProfile?.is_affiliate) {
      return "affiliate";
    }
    return isFreePlan ? "free" : "core";
  }, [authProfile?.is_affiliate, isFreePlan]);

  const selectedPackIsValid = Boolean(overviewData?.credit_pack_options_micros.includes(Number(selectedPackMicros)));
  const canOpenUsagePanel = !isFreePlan;

  const isLoading = loadingBilling || loadingOverview || loadingResources || loadingLedger;
  if (isLoading) {
    return <PageLoader />;
  }

  if (!billingData || !overviewData) {
    return (
      <Page>
        <PageHeader title={t("Billing")} />
        <EmptyState icon={CircleAlert} title={t("Failed to load billing.")}
          action={<Button onClick={() => void retryBilling()}>{t("Retry")}</Button>} />
      </Page>
    );
  }

  const plan = billingData.plan;
  const paymentsEnabled = billingData.payments_enabled === true;
  const billingProfile = billingData.profile;
  const entries = (ledgerData?.entries ?? []).slice(0, 10);
  const resources = resourceData?.items ?? [];

  const submitControls = () => {
    const controls = controlsPayloadFromInputs({ alertInput, budgetInput, budgetEnabled });
    if (!controls) {
      toast({
        title: t("Invalid values"),
        description: budgetEnabled && !currencyInputToMicros(budgetInput)
          ? t("Enter a budget above zero or turn the limit off.")
          : t("Please enter valid values for alert and budget."),
        variant: "destructive",
      });
      return;
    }

    controlsMutation.mutate({
      usage_alert_micros: controls.usage_alert_micros,
      usage_budget_micros: controls.usage_budget_micros,
      usage_budget_enabled: controls.usage_budget_enabled,
    });
  };

  const loadError = (billingError || overviewError || resourceError || ledgerError) as Error | null;
  const date = (value: string | null | undefined) => value ? new Date(value).toLocaleDateString(language) : t("n/a");
  const { controls } = overviewData;

  return (
    <Page>
      <PageHeader title={t("Billing")} />

      {checkout.status && <Alert role="status">
        {checkout.status === "confirmed" ? t("Checkout confirmed. Your account has been updated.")
          : checkout.status === "canceled" ? t("Checkout canceled.")
          : checkout.status === "expired" ? t("Checkout expired.")
          : checkout.status === "unknown" ? t("Could not verify checkout. Check your balance before paying again.")
          : t("Waiting for payment confirmation. Do not pay again.")}
        {unresolved && checkout.retry && <Button size="sm" variant="ghost" disabled={checkout.busy}
          onClick={() => void checkout.retry?.()}>{t("Retry")}</Button>}
        <Button size="sm" variant="ghost" onClick={checkout.dismiss}>{t("Dismiss")}</Button>
      </Alert>}
      {loadError && <Alert variant="destructive">{t("Failed to load billing data")}
        <Button variant="ghost" onClick={() => void retryBilling()}>{t("Retry")}</Button></Alert>}

      <SettingsPanel>
        <SettingsSection id="billing-plan" title={t("Current plan")}
          badge={statusLabel !== "none" && <Badge variant={statusLabel === "active" || statusLabel === "trialing" ? "success" : "warning"}>
            <span className="inline-block first-letter:uppercase">{t(statusLabel)}</span>
          </Badge>}>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="font-display text-3xl font-bold tracking-tight">
              {plan?.display_name || t("Free")}
              <span className="ml-2 font-sans text-sm font-normal tracking-normal text-muted-foreground">
                {formatMicros(plan?.base_price_micros || 0)} / {t(plan?.billing_interval || "month")}
              </span>
            </p>
            {paymentsEnabled && <Button onClick={() => subscribeMutation.mutate()} disabled={subscribeMutation.isPending || unresolved}>
              {subscribeMutation.isPending && <Spinner />}
              {isFreePlan ? t("Upgrade to Core") : t("Change plan")}
            </Button>}
          </div>
          {paymentsEnabled && (isFreePlan ? (
            <p className="text-sm text-muted-foreground">{t("Move to Core to unlock the account usage panel and advanced controls.")}</p>
          ) : (
            <DetailList items={[
              { label: t("Period start"), value: date(billingProfile.current_period_start) },
              { label: t("Period end"), value: date(billingProfile.current_period_end) },
              { label: t("Pending overage"), value: formatMicros(billingProfile.pending_overage_micros || 0) },
            ]} />
          ))}
        </SettingsSection>
        {paymentsEnabled && !isFreePlan && (
          <SettingsSection id="billing-payment" title={t("Update payment information")} description={t("Manage your payment methods and billing details.")}>
            <SettingsActions>
              <Button variant="outline" onClick={() => portalMutation.mutate()} disabled={portalMutation.isPending}>
                {portalMutation.isPending && <Spinner />}{t("Update payment method")}
              </Button>
              <Button variant="ghost" onClick={() => portalMutation.mutate()} disabled={portalMutation.isPending}>{t("Cancel subscription")}</Button>
            </SettingsActions>
          </SettingsSection>
        )}
        {accountType === "affiliate" && (
          <SettingsSection id="billing-affiliate" title={t("Affiliate account")}
            description={t("Referral payouts are managed in the Affiliate dashboard. Billing actions here apply to your own account usage.")}>
            <Button variant="outline" onClick={() => setLocation("/affiliate")}>{t("Open Affiliate Dashboard")}</Button>
          </SettingsSection>
        )}
      </SettingsPanel>

      {canOpenUsagePanel && <>
        <Section title={t("Usage overview")} id="billing-usage" actions={<>
          <Button variant="outline" onClick={() => setManageOpen(true)}><Settings2 aria-hidden="true" />{t("Manage spending controls")}</Button>
          {paymentsEnabled && <Button onClick={() => setPurchaseOpen(true)} disabled={!selectedPackIsValid || unresolved}><Banknote aria-hidden="true" />{t("Purchase credit pack")}</Button>}
        </>}>
          <div className="grid gap-3 sm:gap-4 md:grid-cols-3">
            <StatCard label={t("Total available credits")} value={formatMicros(overviewData.total_available_credits_micros)}
              sub={`${t("Resets at")} ${date(billingProfile.current_period_end)}`} />
            <StatCard label={t("Credits used this month")} value={formatMicros(overviewData.included_used_this_month_micros)}
              sub={`${t("Included remaining")}: ${formatMicros(overviewData.included_remaining_micros)}`} />
            <StatCard label={t("Additional usage")} value={formatMicros(overviewData.additional_usage_this_month_micros)}
              sub={`${t("Alert")}: ${controls.usage_alert_micros ? formatMicros(controls.usage_alert_micros) : t("Not set")} · ${t("Budget")}: ${
                controls.usage_budget_enabled && controls.usage_budget_micros ? formatMicros(controls.usage_budget_micros) : t("Not set")}`} />
          </div>
        </Section>

        <div className="!mt-group grid items-start gap-group xl:grid-cols-2 xl:gap-6">
          <Section title={t("Resource usage")} id="billing-resources">
            {resources.length === 0 ? <EmptyState compact icon={BarChart3} title={t("No resource usage yet for this month.")} /> : (
              <Card className="overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("Resource")}</TableHead>
                      <TableHead className="text-right">{t("Usage total")}</TableHead>
                      <TableHead className="text-right">{t("Unit price")}</TableHead>
                      <TableHead className="text-right">{t("Cost accrued")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {resources.map((item) => (
                      <TableRow key={item.resource_key}>
                        <TableCell>
                          <p className="font-medium">{t(item.label)}</p>
                          <p className="text-xs text-muted-foreground">{item.usage_count} {t("events")}</p>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{formatMicros(item.usage_total_micros)}</TableCell>
                        <TableCell className="text-right tabular-nums">{t(item.unit_price_label)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatMicros(item.cost_accrued_micros)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Card>
            )}
          </Section>

          <Section title={t("Credits breakdown")} id="billing-breakdown">
            <Card className="px-5 py-2">
              <DetailList items={[
                { label: t("Credit packs"), value: formatMicros(overviewData.credit_pack_balance_micros) },
                { label: t("Promotional credits"), value: formatMicros(overviewData.promotional_credits_micros) },
                { label: t("Gifted credits"), value: formatMicros(overviewData.gifted_credits_micros) },
              ]} />
            </Card>
          </Section>
        </div>

        <Section title={t("Billing ledger")} id="billing-ledger">
          {entries.length === 0 ? <EmptyState compact icon={Receipt} title={t("No billing entries yet.")} /> : (
            <Card className="overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("Entry")}</TableHead>
                    <TableHead>{t("Date")}</TableHead>
                    <TableHead className="text-right">{t("Included")}</TableHead>
                    <TableHead className="text-right">{t("Amount")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {entries.map((entry) => (
                    <TableRow key={entry.id}>
                      <TableCell className="font-medium"><span className="inline-block first-letter:uppercase">{t(formatEntryType(entry.entry_type))}</span></TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">{new Date(entry.created_at).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" })}</TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">{formatMicros(entry.balance_included_after_micros || 0)}</TableCell>
                      <TableCell className={cn("text-right font-medium tabular-nums", entry.amount_micros >= 0 && "text-success")}>
                        {entry.amount_micros < 0 ? "-" : "+"}{formatMicros(Math.abs(entry.amount_micros))}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          )}
        </Section>
      </>}

      <Dialog open={manageOpen} onOpenChange={next => { if (!controlsMutation.isPending && (next || discardControls())) setManageOpen(next); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Manage monthly spending")}</DialogTitle>
            <DialogDescription>
              {t("Usage alerts and budgets help control additional usage beyond your included credits.")}
            </DialogDescription>
          </DialogHeader>
          <FormField label={t("Set usage alert")} htmlFor="usage-alert-input">
            <MoneyInput id="usage-alert-input" value={alertInput} onChange={(event) => setAlertInput(event.target.value)} />
          </FormField>
          <div className="space-y-2">
            <SettingRow label={t("Set usage budget")} htmlFor="usage-budget-toggle">
              <Switch id="usage-budget-toggle" checked={budgetEnabled} onCheckedChange={setBudgetEnabled} />
            </SettingRow>
            {budgetEnabled && <MoneyInput aria-label={t("Set usage budget")} value={budgetInput} onChange={(event) => setBudgetInput(event.target.value)} />}
          </div>
          <DialogFooter>
            <SaveButton type="button" onClick={submitControls} pending={controlsMutation.isPending}>{t("Save")}</SaveButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={purchaseOpen} onOpenChange={next => { if (!purchasePackMutation.isPending) setPurchaseOpen(next); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Purchase a credit pack")}</DialogTitle>
            <DialogDescription>
              {t("Credit packs provide upfront spend control and are consumed before overage charges.")}
            </DialogDescription>
          </DialogHeader>
          <div role="group" aria-label={t("Choose a credit pack size")} className="grid grid-cols-3 gap-2">
            {overviewData.credit_pack_options_micros.map((micros) => (
              <Choice key={micros} selected={selectedPackMicros === String(micros)} onClick={() => setSelectedPackMicros(String(micros))}
                className="py-4 text-center font-medium tabular-nums">{formatMicros(micros)}</Choice>
            ))}
          </div>
          <DialogFooter>
            <Button onClick={() => purchasePackMutation.mutate(Number(selectedPackMicros))} disabled={!paymentsEnabled || purchasePackMutation.isPending || !selectedPackIsValid}>
              {purchasePackMutation.isPending && <Spinner />}
              {t("Continue to payment")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  );
}
