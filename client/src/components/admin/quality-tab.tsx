import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Gauge } from "lucide-react";
import { PageLoader } from "@/components/page-loader";
import { SegmentedControl } from "@/components/ui/choice";
import { DetailList } from "@/components/ui/detail-list";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page";
import { Panel } from "@/components/ui/panel";
import { useTranslation } from "@/hooks/useTranslation";
import { adminFetch, formatCost } from "@/lib/admin";
import { LoadError } from "./load-error";

/** Answer of GET /api/admin/quality (server/routes/admin-quality.routes.ts). */
interface QualityResponse {
  window_days: number;
  feedback: { up: number; down: number; rated: number; total_posts: number };
  critic: {
    total: number;
    by_outcome: Record<string, number>;
    text_free_compliance_rate: number | null;
    reroll_events: number;
    total_reroll_cost_usd_micros: number;
  };
  fallback: { total: number; by_call_class: Record<string, number> };
}

/** The outcomes of server/services/observability.service.ts. Any other value shows as it came. */
const criticOutcomes: Record<string, string> = {
  pass: "Pass",
  soft_fail_accepted_best: "Soft fail (best kept)",
  hard_fail_all_attempts: "Hard fail (all attempts)",
  critic_unavailable: "Critic unavailable",
};

function rate(part: number | null | undefined, whole: number) {
  return part == null || whole <= 0 ? "—" : `${((part / whole) * 100).toFixed(1)}%`;
}

export function QualityTab() {
  const { t } = useTranslation();
  const [days, setDays] = useState(30);
  const { data, isLoading, error } = useQuery<QualityResponse>({
    queryKey: ["/api/admin/quality", days],
    queryFn: () => adminFetch(`/api/admin/quality?days=${days}`),
    staleTime: 0,
  });

  const header = (
    <PageHeader title={t("Quality")} description={t("User feedback, visual critic outcomes, and model fallback rates in one place.")}
      actions={<SegmentedControl label={t("Period")} value={days} onChange={setDays}
        options={[7, 30, 90].map(value => ({ value, label: `${value}d`, testId: `button-quality-window-${value}` }))} />} />
  );

  if (isLoading) return <>{header}<PageLoader /></>;
  if (!data) return <>{header}<LoadError title={t("Failed to load quality data.")} error={error} /></>;

  const { feedback, critic, fallback } = data;
  if (!feedback.rated && !feedback.total_posts && !critic.total && !fallback.total) {
    return <>{header}<EmptyState icon={Gauge} title={t("No quality data in this window yet")} testId="text-quality-empty" /></>;
  }
  const outcomes = Array.from(new Set([...Object.keys(criticOutcomes), ...Object.keys(critic.by_outcome)]));

  return (
    <>
      {header}
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <Panel title={t("User feedback")} description={t("Thumbs up/down votes on generated posts")} testId="card-quality-feedback">
          <DetailList items={[
            { label: t("Helpful"), value: feedback.up },
            { label: t("Not helpful"), value: feedback.down },
            { label: t("Positive rate"), value: rate(feedback.up, feedback.rated) },
            { label: t("Participation"), value: `${feedback.rated} / ${feedback.total_posts} (${rate(feedback.rated, feedback.total_posts)})` },
          ]} />
        </Panel>
        <Panel title={t("Visual critic")} description={t("Composition, legibility, and color-harmony scoring outcomes")} testId="card-quality-critic">
          <DetailList items={[
            ...outcomes.map(outcome => {
              const count = critic.by_outcome[outcome] ?? 0;
              return { label: criticOutcomes[outcome] ? t(criticOutcomes[outcome]) : outcome, value: `${count} (${rate(count, critic.total)})` };
            }),
            { label: t("Text-free compliance"), value: rate(critic.text_free_compliance_rate, 1) },
            { label: t("Re-roll events"), value: critic.reroll_events },
            { label: t("Re-roll cost"), value: formatCost(critic.total_reroll_cost_usd_micros) },
          ]} />
        </Panel>
        <Panel title={t("Model fallbacks")} description={t("How often the gateway fell back to a secondary model")} testId="card-quality-fallback">
          <DetailList items={[
            { label: t("Total fallbacks"), value: fallback.total },
            ...Object.entries(fallback.by_call_class).map(([name, count]) => ({ label: name, value: count })),
          ]} />
        </Panel>
      </div>
    </>
  );
}
