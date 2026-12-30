import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { CalendarRange, RefreshCw } from "lucide-react";
import type { DateRange } from "react-day-picker";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { PageLoader } from "@/components/page-loader";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { SegmentedControl } from "@/components/ui/choice";
import { DetailList } from "@/components/ui/detail-list";
import { IconAction } from "@/components/ui/icon-action";
import { Meter } from "@/components/ui/meter";
import { PageHeader } from "@/components/ui/page";
import { Panel } from "@/components/ui/panel";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { LoadingState } from "@/components/ui/spinner";
import { StatCard, statGridClass } from "@/components/ui/stat-card";
import { useIsMobile } from "@/hooks/use-mobile";
import { useTranslation } from "@/hooks/useTranslation";
import { adminFetch, formatCost, formatTokens } from "@/lib/admin";
import type { AdminStats, TokenModelUsage } from "@/lib/admin/types";
import { dateLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { GenerationStatus } from "./generation-status";
import {
  GenerationFilters, generationsUrl, type GenerationsResponse, type GenerationStatusFilter, type GenerationTypeFilter,
} from "./generations-tab";
import { LoadError } from "./load-error";
import { OperationalAlerts } from "./operational-alerts";

const day = (date: Date) => format(date, "yyyy-MM-dd");
const percent = (value: number) => `${value.toFixed(value >= 10 ? 0 : 1)}%`;

function EconomicsChart({ stats }: { stats: AdminStats }) {
  const { t, language } = useTranslation();
  const data = stats.analytics.daily.map(entry => ({
    label: new Date(`${entry.date}T00:00:00`).toLocaleDateString(dateLocale(language), { month: "short", day: "numeric" }),
    revenue: entry.chargedAmountMicros / 1_000_000,
    cost: entry.costUsdMicros / 1_000_000,
  }));
  const series = { revenue: { label: t("Revenue"), color: "hsl(var(--success))" }, cost: { label: t("Cost"), color: "hsl(var(--primary))" } };
  return (
    <ChartContainer config={series} className="aspect-auto h-72 w-full">
      <AreaChart data={data}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={20} />
        <YAxis tickLine={false} axisLine={false} width={64} tickFormatter={value => `$${Number(value).toFixed(2)}`} />
        <ChartTooltip content={<ChartTooltipContent formatter={(value, name) => (
          <span className="flex w-full items-center justify-between gap-4">
            <span className="text-muted-foreground">{series[name as keyof typeof series]?.label ?? name}</span>
            <span className="tabular-nums">${Number(value).toFixed(4)}</span>
          </span>
        )} />} />
        {(["revenue", "cost"] as const).map(name => (
          <Area key={name} type="monotone" dataKey={name} stroke={`var(--color-${name})`} fill={`var(--color-${name})`} fillOpacity={0.12} strokeWidth={2} />
        ))}
      </AreaChart>
    </ChartContainer>
  );
}

function ModelList({ title, models, empty }: { title: string; models: readonly TokenModelUsage[]; empty: string }) {
  const { t } = useTranslation();
  return (
    <div>
      <h3 className="text-sm font-semibold">{title}</h3>
      {models.length ? (
        <DetailList items={models.slice(0, 4).map(model => ({
          label: <span className="break-all text-foreground">{model.model}</span>,
          value: <span className="font-normal text-muted-foreground">{formatTokens(model.tokens)} {t("tokens")} · {model.events} {t("events")}</span>,
        }))} />
      ) : <p className="py-3 text-sm text-muted-foreground">{empty}</p>}
    </div>
  );
}

export function DashboardTab() {
  const { t, language } = useTranslation();
  const isMobile = useIsMobile();
  const [days, setDays] = useState(14);
  const [range, setRange] = useState<DateRange | undefined>();
  const [status, setStatus] = useState<GenerationStatusFilter>("all");
  const [type, setType] = useState<GenerationTypeFilter>("all");
  const custom = range?.from && range.to ? { from: day(range.from), to: day(range.to) } : null;

  const statsQuery = useQuery<AdminStats>({
    queryKey: ["/api/admin/stats", custom ?? days],
    queryFn: () => adminFetch(`/api/admin/stats?${custom ? `from=${custom.from}&to=${custom.to}` : `days=${days}`}`),
  });
  const recentQuery = useQuery<GenerationsResponse>({
    queryKey: ["/api/admin/generations", "dashboard", 6, status, type],
    queryFn: () => adminFetch(generationsUrl({ limit: 6, status, type })),
  });
  const { data: stats } = statsQuery;
  const analytics = stats?.analytics;
  const recent = recentQuery.data?.generations ?? [];
  const refreshing = statsQuery.isFetching || recentQuery.isFetching;

  return (
    <>
      <PageHeader title={t("Dashboard")} actions={<>
        <SegmentedControl label={t("Period")} value={custom ? null : days} onChange={value => { setRange(undefined); setDays(value); }}
          options={[7, 14, 30, 90].map(value => ({ value, label: `${value}d` }))} />
        <Popover>
          <PopoverTrigger asChild>
            <Button variant={custom ? "secondary" : "outline"}>
              <CalendarRange aria-hidden="true" />
              {range?.from && range.to ? `${format(range.from, "dd/MM")} – ${format(range.to, "dd/MM")}` : t("Custom range")}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-auto p-2">
            <Calendar mode="range" numberOfMonths={isMobile ? 1 : 2} selected={range} onSelect={setRange} disabled={date => date > new Date()} initialFocus />
            <div className="flex items-center justify-between gap-3 px-3 pb-2">
              <p className="text-xs text-muted-foreground">{t(custom ? "Custom range applied" : "Choose both dates")}</p>
              <Button variant="ghost" size="sm" disabled={!range} onClick={() => setRange(undefined)}>{t("Clear")}</Button>
            </div>
          </PopoverContent>
        </Popover>
        <IconAction icon={RefreshCw} label={t("Refresh")} variant="outline" className={cn("h-10 w-10", refreshing && "[&_svg]:animate-spin")}
          disabled={refreshing} onClick={() => { void statsQuery.refetch(); void recentQuery.refetch(); }} />
      </>} />

      <OperationalAlerts />

      {statsQuery.isLoading && <PageLoader />}
      {statsQuery.error && <LoadError title={t("Admin data failed to load")} error={statsQuery.error} />}

      {stats && analytics && <>
        <div className={statGridClass}>
          <StatCard label={t("Total Users")} value={stats.totalUsers} sub={`+${stats.newUsersToday} ${t("today")}`} />
          <StatCard label={t("Total Posts")} value={stats.totalPosts} sub={`+${stats.newPostsToday} ${t("today")}`} />
          <StatCard label={t("Paid Users")} value={stats.activeSubscribers} sub={`${percent(stats.paidRate)} ${t("conversion")}`} />
          <StatCard label={t("Revenue")} value={formatCost(stats.totalChargedAmountMicros)} sub={`${formatCost(stats.grossProfitMicros)} ${t("gross profit")}`} />
        </div>

        <section aria-labelledby="dashboard-period" className="space-y-4">
          <div className="space-y-1">
            <h2 id="dashboard-period" className="section-title">{t("In the period")}</h2>
            <p className="text-sm text-muted-foreground">{custom ? `${custom.from} – ${custom.to}` : `${days} ${t("days")}`}</p>
          </div>
          <div className={statGridClass}>
            <StatCard label={t("Provider Cost")} value={formatCost(analytics.costUsdMicros)}
              sub={`${formatCost(analytics.averageCostPerEventMicros)} ${t("per event")}`} />
            <StatCard label={t("Gross Profit")} value={formatCost(analytics.grossProfitMicros)}
              sub={`${formatCost(analytics.averageRevenuePerEventMicros)} ${t("revenue per event")}`} />
            <StatCard label={t("Total Tokens")} value={formatTokens(analytics.totalTokens)} sub={`${analytics.usageEvents} ${t("events in window")}`} />
            <StatCard label={t("Posting Users")} value={analytics.postingUsers} sub={`${analytics.posts} ${t("posts in window")}`} />
          </div>

          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(20rem,1fr)]">
            <Panel title={t("Revenue vs Cost")} description={t("Daily platform economics over the selected analysis window.")}>
              <EconomicsChart stats={stats} />
            </Panel>
            <Panel title={t("Token Mix")} description={t("Where token consumption is happening across the platform.")}>
              <div className="space-y-6">
                {([
                  ["Text input", analytics.textInputTokens, analytics.textInputCostUsdMicros],
                  ["Text output", analytics.textOutputTokens, analytics.textOutputCostUsdMicros],
                  ["Image input", analytics.imageInputTokens, analytics.imageInputCostUsdMicros],
                  ["Image output", analytics.imageOutputTokens, analytics.imageOutputCostUsdMicros],
                ] as const).map(([label, tokens, cost]) => (
                  <Meter key={label} label={t(label)} percent={analytics.totalTokens ? (tokens / analytics.totalTokens) * 100 : 0}
                    value={<>{formatTokens(tokens)} <span className="font-normal text-muted-foreground">· {formatCost(cost)}</span></>} />
                ))}
                {analytics.unattributedCostUsdMicros > 0 && (
                  <p className="text-xs text-muted-foreground">{t("Unattributed cost")}: {formatCost(analytics.unattributedCostUsdMicros)}</p>
                )}
              </div>
            </Panel>
          </div>

          <div className="grid items-start gap-4 xl:grid-cols-2">
            <Panel title={t("Growth Funnel")} description={t("Quick view of onboarding, activation, and monetization health.")}>
              <div className="space-y-6">
                <Meter label={t("Brand Setup")} value={percent(stats.brandSetupRate)} percent={stats.brandSetupRate}
                  hint={`${stats.totalBrands} / ${stats.totalUsers} ${t("users with brand configured")}`} />
                <Meter label={t("Posting Activation")} value={percent(stats.postingRate)} percent={stats.postingRate}
                  hint={`${stats.postingUsers} ${t("users already generated at least one post")}`} />
                <Meter label={t("Paid Conversion")} value={percent(stats.paidRate)} percent={stats.paidRate}
                  hint={`${stats.activeSubscribers} ${t("buyers")} · ${stats.trialingUsers} ${t("still in free tier")} · ${stats.quotaExhausted} ${t("with low balance")}`} />
              </div>
            </Panel>
            <Panel title={t("Models in Use")} description={t("Most active text and image models based on token volume.")}>
              <div className="grid gap-6 md:grid-cols-2">
                <ModelList title={t("Text Models")} models={analytics.textModels} empty={t("No text model usage yet.")} />
                <ModelList title={t("Image Models")} models={analytics.imageModels} empty={t("No image model usage yet.")} />
              </div>
            </Panel>
          </div>
        </section>
      </>}

      <Panel title={t("Recent Generations")} className="!mt-group" flush={recent.length > 0}
        actions={<GenerationFilters status={status} onStatus={setStatus} type={type} onType={setType} />}>
        {recentQuery.error ? <LoadError title={t("Failed to load generations.")} error={recentQuery.error} />
          : recentQuery.isLoading ? <LoadingState />
          : recent.length ? (
            <ul className="divide-y divide-card-border">
              {recent.map(item => (
                <li key={`${item.status}-${item.id}`} className="flex flex-col gap-2 px-5 py-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:gap-6">
                  <div className="min-w-0 space-y-1">
                    <p className="line-clamp-2 break-words text-sm">{item.original_prompt || item.error_message || t("No prompt provided.")}</p>
                    <p className="break-words text-xs text-muted-foreground">
                      {item.user_email} · {t(item.content_type === "video" ? "Video" : "Image")} · {formatTokens(item.tokens_total)} {t("tokens")} · {new Date(item.created_at).toLocaleString(dateLocale(language))}
                    </p>
                  </div>
                  <GenerationStatus failed={item.status === "failed"} />
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">{t("No generations found.")}</p>}
      </Panel>
    </>
  );
}
