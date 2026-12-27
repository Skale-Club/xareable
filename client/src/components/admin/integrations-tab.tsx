import { useQuery } from "@tanstack/react-query";
import { PageLoader } from "@/components/page-loader";
import { Badge } from "@/components/ui/badge";
import { DetailList } from "@/components/ui/detail-list";
import { PageHeader } from "@/components/ui/page";
import { Panel } from "@/components/ui/panel";
import { SettingsPanel } from "@/components/ui/settings-panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useTranslation } from "@/hooks/useTranslation";
import { adminFetch } from "@/lib/admin";
import type { AdminFacebookDatasetStatus, AdminGA4Status, AdminGHLStatus, AdminIntegrationsStatus, AdminTelegramStatus } from "@shared/schema";
import { FacebookSection } from "./integrations/facebook-section";
import { Ga4Section } from "./integrations/ga4-section";
import { GhlSection } from "./integrations/ghl-section";
import { StripePlansSection } from "./integrations/stripe-plans-section";
import { TagManagerSection } from "./integrations/tag-manager-section";
import { TelegramSection } from "./integrations/telegram-section";
import { LoadError } from "./load-error";

const statusEndpoint = "/api/admin/integrations/status";

function Services({ status }: { status: AdminIntegrationsStatus }) {
  const { t } = useTranslation();
  const services: [title: string, description: string, items: [label: string, ready: boolean][]][] = [
    ["Google Gemini", "AI generation keys used by the platform", [["Server Gemini API key", status.gemini_server_key_configured]]],
    ["Stripe", "Billing and webhook processing", [
      ["Secret key", status.stripe_secret_key_configured], ["Webhook secret", status.stripe_webhook_secret_configured],
    ]],
    ["Supabase", "Database, auth, and storage configuration", [
      ["Project URL", status.supabase_url_configured], ["Anon key", status.supabase_anon_key_configured],
      ["Service role key", status.supabase_service_role_key_configured],
    ]],
  ];
  return (
    <div className="grid items-start gap-4 lg:grid-cols-3">
      {services.map(([title, description, items]) => (
        <Panel key={title} title={title} description={t(description)}>
          <DetailList items={items.map(([label, ready]) => ({
            label: t(label), value: <Badge variant={ready ? "success" : "destructive"}>{t(ready ? "Connected" : "Missing")}</Badge>,
          }))} />
        </Panel>
      ))}
    </div>
  );
}

function WebsiteEvents() {
  const { t } = useTranslation();
  const { data: ga4Status } = useQuery<AdminGA4Status>({ queryKey: ["/api/admin/ga4"] });
  const { data: facebookStatus } = useQuery<AdminFacebookDatasetStatus>({ queryKey: ["/api/admin/facebook-dataset"] });
  const { data: ghlStatus } = useQuery<AdminGHLStatus>({ queryKey: ["/api/admin/ghl"] });
  const { data: telegramStatus } = useQuery<AdminTelegramStatus>({ queryKey: ["/api/admin/telegram"] });
  const ga4 = Boolean(ga4Status?.enabled && ga4Status.connection_status === "connected");
  const facebook = Boolean(facebookStatus?.enabled && facebookStatus.connection_status === "connected");
  const ghl = Boolean(ghlStatus?.enabled && ghlStatus.configured);
  const telegram = Boolean(telegramStatus?.enabled && telegramStatus.configured && telegramStatus.notify_on_new_signup);

  // Without a value, the service does not receive that event.
  const events: { name: string; trigger: string; ghl?: boolean; telegram?: boolean }[] = [
    { name: "CompleteRegistration", trigger: "When a new user signs up", telegram },
    { name: "Lead", trigger: "When onboarding is completed", ghl },
    { name: "ViewContent", trigger: "When a user opens a post" },
    { name: "InitiateCheckout", trigger: "When checkout is started" },
    { name: "Purchase", trigger: "When a payment is completed" },
  ];

  return (
    <Panel flush title={t("Website Events")} description={t("Events configured in the platform and whether they are currently active.")}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("Event")}</TableHead>
            {["GA4", "Facebook", "GHL", "Telegram"].map(name => <TableHead key={name}>{name}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {events.map(event => (
            <TableRow key={event.name}>
              <TableCell className="min-w-56">
                <p className="font-medium">{event.name}</p>
                <p className="text-xs text-muted-foreground">{t(event.trigger)}</p>
              </TableCell>
              {[ga4, facebook, event.ghl, event.telegram].map((active, index) => (
                <TableCell key={index}>
                  {active === undefined ? <span className="text-muted-foreground">—</span>
                    : <Badge variant={active ? "success" : "outline"}>{t(active ? "Active" : "Inactive")}</Badge>}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Panel>
  );
}

export function IntegrationsTab() {
  const { t } = useTranslation();
  const { data, isLoading, error } = useQuery<AdminIntegrationsStatus>({
    queryKey: [statusEndpoint],
    queryFn: () => adminFetch(statusEndpoint),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });

  if (isLoading) return <PageLoader />;
  if (!data) return <LoadError title={t("Integrations failed to load")} error={error} />;

  return (
    <>
      <PageHeader title={t("Integrations")} />
      <Services status={data} />
      <SettingsPanel>
        <TagManagerSection status={data} />
        <Ga4Section />
        <FacebookSection />
        <GhlSection />
        <TelegramSection />
        <StripePlansSection />
      </SettingsPanel>
      <WebsiteEvents />
    </>
  );
}
