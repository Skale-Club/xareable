import { cn } from "@/lib/utils";
import { StatCard } from "@/components/ui/stat-card";
import { FormField } from "@/components/ui/form-field";
import { EmptyState } from "@/components/ui/empty-state";
import { Page, PageHeader, Section } from "@/components/ui/page";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CopyField } from "@/components/ui/copy-field";
import { SaveButton } from "@/components/ui/save-button";
import { SettingsPanel, SettingsSection } from "@/components/ui/settings-panel";
import { DetailList } from "@/components/ui/detail-list";
import { Spinner, LoadingState } from "@/components/ui/spinner";
import { useState } from "react";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { APP_BASE } from "@/lib/app-path";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/lib/auth";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import type {
  AffiliateCommissionHistoryResponse,
  AffiliateDashboardResponse,
  AffiliateReferredAccountsResponse,
} from "@shared/schema";
import { DollarSign, Lock, Users } from "lucide-react";
import { PageLoader } from "@/components/page-loader";

const REFERRAL_CODE_REGEX = /^[a-z0-9][a-z0-9_-]{4,63}$/i;

function formatMicros(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(2)}`;
}

function formatTransactionAmount(micros: number): string {
  const sign = micros < 0 ? "-" : "+";
  return `${sign}${formatMicros(Math.abs(micros))}`;
}

export default function AffiliateDashboardPage() {
  const { user, profile, refreshProfile } = useAuth();
  const { toast } = useToast();
  const { t, language } = useTranslation();
  const [editedCode, setReferralCodeInput] = useState<string>();
  const [editedKey, setAffiliateApiKey] = useState<string>();
  const [savingApiKey, setSavingApiKey] = useState(false);
  const { data, isLoading, isError, refetch } = useQuery<AffiliateDashboardResponse>({
    queryKey: ["/api/affiliate/dashboard"],
    staleTime: 0, refetchOnWindowFocus: true,
    enabled: !!user,
  });
  const { data: commissionsData, isLoading: commissionsLoading, isError: commissionsFailed, refetch: retryCommissions } = useQuery<AffiliateCommissionHistoryResponse>({
    queryKey: ["/api/affiliate/commissions"],
    staleTime: 0, refetchOnWindowFocus: true,
    enabled: !!user && profile?.is_affiliate === true,
  });
  const { data: referredAccountsData, isLoading: referredAccountsLoading, isError: accountsFailed, refetch: retryAccounts } = useQuery<AffiliateReferredAccountsResponse>({
    queryKey: ["/api/affiliate/referred-users"],
    staleTime: 0, refetchOnWindowFocus: true,
    enabled: !!user && profile?.is_affiliate === true,
  });

  const referralCodeInput = editedCode ?? data?.referral_code ?? "";
  const affiliateApiKey = editedKey ?? profile?.api_key ?? "";
  useUnsavedChanges(referralCodeInput !== (data?.referral_code ?? "") || affiliateApiKey !== (profile?.api_key ?? ""));

  const updateReferralCodeMutation = useMutation({
    mutationFn: async (referral_code: string) => {
      const res = await apiRequest("PATCH", "/api/affiliate/referral-code", { referral_code });
      return res.json() as Promise<{ referral_code: string }>;
    },
    onSuccess: ({ referral_code }, submitted) => {
      queryClient.setQueryData<AffiliateDashboardResponse>(["/api/affiliate/dashboard"], prev => prev && { ...prev, referral_code });
      setReferralCodeInput(current => current?.trim().toLowerCase() === submitted ? undefined : current);
      toast({ title: t("Referral code updated") });
      void queryClient.invalidateQueries({ queryKey: ["/api/affiliate/dashboard"] });
    },
    onError: (error: Error) => {
      toast({ title: t("Failed to update referral code"), description: error.message, variant: "destructive" });
    },
  });

  async function handleSaveApiKey() {
    if (!user || savingApiKey) return;
    const key = affiliateApiKey.trim();
    if (!key) {
      toast({ title: t("API Key cannot be empty"), variant: "destructive" });
      return;
    }

    setSavingApiKey(true);
    const sb = supabase();
    const { error } = await sb.from("profiles").update({ api_key: key }).eq("id", user.id);
    setSavingApiKey(false);

    if (error) {
      toast({ title: t("Failed to save API Key"), description: error.message, variant: "destructive" });
      return;
    }

    await refreshProfile();
    setAffiliateApiKey(current => current?.trim() === key ? undefined : current);
    toast({ title: t("Gemini API Key saved successfully") });
  }

  const connectMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/affiliate/connect", {});
      return res.json() as Promise<{ url: string }>;
    },
    onSuccess: ({ url }) => {
      window.location.href = url;
    },
    onError: (error: Error) => {
      toast({ title: t("Connect failed"), description: error.message, variant: "destructive" });
    },
  });
  const loginMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("GET", "/api/affiliate/connect/login");
      return res.json() as Promise<{ url: string }>;
    },
    onSuccess: ({ url }) => {
      window.open(url, "_blank", "noopener,noreferrer");
    },
    onError: (error: Error) => {
      toast({ title: t("Login link failed"), description: error.message, variant: "destructive" });
    },
  });

  if (isLoading) {
    return <PageLoader />;
  }

  if (isError) return <Page><EmptyState icon={Users} title={t("Could not load affiliate data.")}
    action={<Button onClick={() => void refetch()}>{t("Retry")}</Button>} /></Page>;
  if (!profile?.is_affiliate || !data?.is_affiliate) {
    return (
      <Page>
        <EmptyState icon={Lock} title={t("Affiliate Access Required")} description={t("This area is available only for users marked as affiliates.")} />
      </Page>
    );
  }

  const appOrigin = typeof window !== "undefined" ? window.location.origin + APP_BASE : "";
  const normalizedReferralCode = referralCodeInput.trim().toLowerCase();
  const savedReferralCode = (data?.referral_code || "").trim().toLowerCase();
  const referralCodeDirty = normalizedReferralCode !== savedReferralCode;
  const referralCodeValid = REFERRAL_CODE_REGEX.test(normalizedReferralCode);

  const referralLink = savedReferralCode
    ? `${appOrigin}/r/${savedReferralCode}`
    : `${appOrigin}?ref=${user?.id}`;
  const commissionTransactions = commissionsData?.transactions ?? [];
  const linkedAccounts = referredAccountsData?.accounts ?? [];

  return (
    <Page>
      <PageHeader title={t("Affiliate Dashboard")} description={t("Track referrals, commissions, and payout activity.")} />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
        <StatCard label={t("Total Earned")} value={formatMicros(data.total_commission_earned_micros)} />
        <StatCard label={t("Pending Payout")} value={formatMicros(data.pending_commission_micros)} />
        <StatCard label={t("Total Paid")} value={formatMicros(data.total_commission_paid_micros)} />
        <StatCard label={t("Referred Users")} value={data.referred_users_count} />
        <StatCard label={t("Total Clicks")} value={data.total_clicks} />
        <StatCard label={t("Clicks (30 days)")} value={data.clicks_last_30_days} />
      </div>

      <SettingsPanel>
        <SettingsSection id="affiliate-link" title={t("Referral Link")} description={t("Share this link and customize your referral code.")}
          onSubmit={() => { if (!updateReferralCodeMutation.isPending && referralCodeValid && referralCodeDirty) updateReferralCodeMutation.mutate(normalizedReferralCode); }}>
          <CopyField label={t("Referral Link")} value={referralLink} testId="affiliate-link" />
          <FormField label={t("Referral code")} htmlFor="referral-code-input" hint={t("Use 5-64 characters: letters, numbers, hyphen, or underscore.")}
            error={!referralCodeValid && normalizedReferralCode.length > 0 && t("Invalid referral code format.")}>
            <Input id="referral-code-input" value={referralCodeInput} onChange={(event) => setReferralCodeInput(event.target.value.toLowerCase())}
              placeholder="your-company" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          </FormField>
          <SaveButton pending={updateReferralCodeMutation.isPending} disabled={!referralCodeValid || !referralCodeDirty}>{t("Save Referral Code")}</SaveButton>
        </SettingsSection>

        <SettingsSection id="affiliate-payout" title={t("Payout Settings")} description={t("Manage Stripe Connect and payout behavior.")}
          badge={<Badge variant={data.stripe_connect_onboarded ? "success" : "secondary"}>{t(data.stripe_connect_onboarded ? "Connected" : "Not Connected")}</Badge>}>
          <DetailList items={[
            { label: t("Minimum Payout"), value: formatMicros(data.minimum_payout_micros) },
            { label: t("Commission Share"), value: `${data.commission_share_percent.toFixed(1)}%` },
            { label: t("Auto Payout"), value: data.auto_payout_enabled ? t("Enabled") : t("Disabled") },
          ]} />
          {!data.stripe_connect_account_id ? (
            <Button onClick={() => connectMutation.mutate()} disabled={connectMutation.isPending}>
              {connectMutation.isPending && <Spinner />}{t("Connect Stripe")}
            </Button>
          ) : (
            <Button variant="outline" onClick={() => loginMutation.mutate()} disabled={loginMutation.isPending}>
              {loginMutation.isPending && <Spinner />}{t("Open Stripe Dashboard")}
            </Button>
          )}
        </SettingsSection>

        <SettingsSection id="affiliate-key" title={t("Gemini API Key (Affiliate)")} onSubmit={() => void handleSaveApiKey()}
          description={t("As an affiliate, you use your own Google Gemini API key. Your generations do not cost the platform.")}>
          <FormField label={t("Gemini API Key")} htmlFor="affiliate-api-key" hint={<>
            {t("Get your key at")}{" "}
            <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-foreground">aistudio.google.com</a>
          </>}>
            <Input id="affiliate-api-key" type="password" autoComplete="off" value={affiliateApiKey}
              onChange={(event) => setAffiliateApiKey(event.target.value)} placeholder="AIza..." />
          </FormField>
          <SaveButton pending={savingApiKey}>{t("Save API Key")}</SaveButton>
        </SettingsSection>
      </SettingsPanel>

      <Section title={t("Linked Accounts")} description={t("Accounts currently attributed to your referral link.")} id="affiliate-accounts">
        {referredAccountsLoading ? <LoadingState label={t("Loading linked accounts...")} />
          : accountsFailed ? <Button variant="outline" onClick={() => void retryAccounts()}>{t("Retry")} · {t("Linked Accounts")}</Button>
          : linkedAccounts.length === 0 ? <EmptyState compact icon={Users} title={t("No linked accounts yet.")} /> : (
            <Card className="overflow-hidden">
              <Table>
                <TableHeader><TableRow><TableHead>{t("Email")}</TableHead><TableHead>{t("Company")}</TableHead><TableHead>{t("Joined")}</TableHead></TableRow></TableHeader>
                <TableBody>
                  {linkedAccounts.map((account) => (
                    <TableRow key={account.id}>
                      <TableCell className="font-medium">{account.email || t("No email")}</TableCell>
                      <TableCell>{account.company_name || t("No company yet")}</TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">{new Date(account.created_at).toLocaleDateString(language)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          )}
      </Section>

      <Section title={t("Commission History")} id="affiliate-commissions">
        {commissionsLoading ? <LoadingState />
          : commissionsFailed ? <Button variant="outline" onClick={() => void retryCommissions()}>{t("Retry")} · {t("Commissions")}</Button>
          : commissionTransactions.length === 0 ? <EmptyState compact icon={DollarSign} title={t("No commission transactions yet.")} /> : (
            <Card className="overflow-hidden">
              <Table>
                <TableHeader><TableRow><TableHead>{t("Entry")}</TableHead><TableHead>{t("Date")}</TableHead><TableHead className="text-right">{t("Amount")}</TableHead></TableRow></TableHeader>
                <TableBody>
                  {commissionTransactions.map((transaction) => (
                    <TableRow key={transaction.id}>
                      <TableCell>
                        <p className="font-medium">{transaction.kind === "payout" ? t("Payout") : t("Commission")}</p>
                        {transaction.description && <p className="text-xs text-muted-foreground">{transaction.description}</p>}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">{new Date(transaction.created_at).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" })}</TableCell>
                      <TableCell className={cn("text-right font-medium tabular-nums", transaction.amount_micros >= 0 && "text-success")}>{formatTransactionAmount(transaction.amount_micros)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          )}
      </Section>
    </Page>
  );
}
