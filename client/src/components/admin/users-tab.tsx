import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, Users } from "lucide-react";
import { useLocation } from "wouter";
import { PageLoader } from "@/components/page-loader";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page";
import { SearchField } from "@/components/ui/search-field";
import { Spinner } from "@/components/ui/spinner";
import { StatCard, statGridClass } from "@/components/ui/stat-card";
import { useAdminMutation } from "@/hooks/admin/use-admin-mutation";
import { useTranslation } from "@/hooks/useTranslation";
import { adminFetch, formatCost, formatTokens, matchStatus } from "@/lib/admin";
import type { AdminStats, AdminUser, SortDir, SortField, StatusFilter } from "@/lib/admin/types";
import { useAuth } from "@/lib/auth";
import { LoadError } from "./load-error";
import { UserDetailsDialog } from "./users/user-details-dialog";
import { UsersTable } from "./users/users-table";

const filters: { key: StatusFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "affiliate", label: "Affiliates" },
  { key: "active", label: "Credit Buyers" },
  { key: "trialing", label: "Free Left" },
  { key: "exhausted", label: "Low Balance" },
];

const sortValue: Record<SortField, (user: AdminUser) => number> = {
  usage: user => user.total_tokens,
  cost: user => user.total_cost_usd_micros,
  joined: user => new Date(user.created_at).getTime(),
};

export function UsersTab() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const [, setLocation] = useLocation();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [sort, setSort] = useState<{ field: SortField; dir: SortDir }>({ field: "joined", dir: "desc" });
  const [openId, setOpenId] = useState<string | null>(null);

  const statsQuery = useQuery<AdminStats>({ queryKey: ["/api/admin/stats"], queryFn: () => adminFetch("/api/admin/stats") });
  const usersQuery = useQuery<{ users: AdminUser[] }>({ queryKey: ["/api/admin/users"], queryFn: () => adminFetch("/api/admin/users") });
  const sync = useAdminMutation<void, { total_auth_users: number; synced_profiles: number }>({
    request: () => ["POST", "/api/admin/users/sync"],
    refresh: [["/api/admin/users"], ["/api/admin/stats"]],
    success: result => ({
      title: t("Users synced"),
      description: `${result.synced_profiles} ${t("profiles updated")} / ${result.total_auth_users} ${t("auth users")}`,
    }),
    failure: "Sync failed",
  });

  if (usersQuery.isLoading) return <PageLoader />;

  const stats = statsQuery.data;
  const users = usersQuery.data?.users ?? [];
  const error = usersQuery.error ?? statsQuery.error;
  const query = search.trim().toLowerCase();
  const visible = users
    .filter(entry => matchStatus(entry, filter) && (!query || [entry.email, entry.brand_name].some(text => text?.toLowerCase().includes(query))))
    .sort((a, b) => (sortValue[sort.field](a) - sortValue[sort.field](b)) * (sort.dir === "desc" ? -1 : 1));

  return (
    <>
      <PageHeader title={t("Users")} actions={
        <Button variant="outline" onClick={() => sync.mutate()} disabled={sync.isPending} data-testid="button-sync-users">
          {sync.isPending ? <Spinner /> : <RefreshCw aria-hidden="true" />}{t("Sync users")}
        </Button>
      } />
      {error && <LoadError title={t("Admin data failed to load")} error={error} />}
      <div className={statGridClass}>
        <StatCard label={t("Total Users")} value={stats?.totalUsers ?? "—"} sub={`+${stats?.newUsersToday ?? 0} ${t("today")}`}
          loading={statsQuery.isLoading} testId="stat-total-users" />
        <StatCard label={t("Paid Users")} value={stats?.activeSubscribers ?? "—"} sub={`${stats?.trialingUsers ?? 0} ${t("on free trial")}`}
          loading={statsQuery.isLoading} testId="stat-paid-users" />
        <StatCard label={t("Quota Exhausted")} value={stats?.quotaExhausted ?? "—"} sub={t("Free trial at limit")}
          loading={statsQuery.isLoading} testId="stat-quota-exhausted" />
        <StatCard label={t("Platform Cost")} value={stats ? formatCost(stats.totalCostUsdMicros) : "—"}
          sub={`${stats?.totalUsageEvents ?? 0} ${t("total events")} · ${formatTokens(stats?.totalTokens)} ${t("tokens")}`}
          loading={statsQuery.isLoading} onClick={() => setLocation("/admin/pricing")} testId="stat-platform-cost" />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <SearchField value={search} onChange={event => setSearch(event.target.value)} placeholder={t("Search by email or brand...")} data-testid="input-search-users" />
        <div role="group" aria-label={t("Filter")} className="flex flex-wrap gap-2">
          {filters.map(({ key, label }) => {
            const count = users.filter(entry => matchStatus(entry, key)).length;
            return (count > 0 || key === "all") && (
              <Choice key={key} shape="pill" selected={filter === key} onClick={() => setFilter(key)} data-testid={`filter-${key}`}>
                {t(label)}<span className="tabular-nums text-muted-foreground">{count}</span>
              </Choice>
            );
          })}
        </div>
      </div>
      {visible.length === 0 ? <EmptyState icon={Users} title={t("No users found")} /> : (
        <UsersTable users={visible} currentUserId={user?.id} sort={sort} onOpen={setOpenId}
          onSort={field => setSort(current => ({ field, dir: current.field === field && current.dir === "desc" ? "asc" : "desc" }))} />
      )}
      <UserDetailsDialog user={users.find(entry => entry.id === openId) ?? null} isSelf={openId === user?.id} onClose={() => setOpenId(null)}
        affiliates={users.filter(entry => entry.is_affiliate)} />
    </>
  );
}
