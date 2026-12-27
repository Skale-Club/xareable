import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useTranslation } from "@/hooks/useTranslation";
import { formatBalance, formatCost, formatTokens } from "@/lib/admin";
import type { AdminUser, SortDir, SortField } from "@/lib/admin/types";
import { dateLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";

export function planName(user: AdminUser) {
  return user.plan_name?.trim() || "Free";
}

export function UsersTable({ users, currentUserId, sort, onSort, onOpen }: {
  users: readonly AdminUser[];
  currentUserId?: string;
  sort: { field: SortField; dir: SortDir };
  onSort: (field: SortField) => void;
  onOpen: (userId: string) => void;
}) {
  const { t, language } = useTranslation();

  const sortHead = (field: SortField, label: string, right = false) => {
    const active = sort.field === field;
    const Icon = !active ? ArrowUpDown : sort.dir === "desc" ? ArrowDown : ArrowUp;
    return (
      <TableHead className={cn(right && "text-right")} aria-sort={!active ? undefined : sort.dir === "desc" ? "descending" : "ascending"}>
        <Button variant="ghost" size="sm" className={cn("-mx-3 text-xs", active && "text-foreground")} onClick={() => onSort(field)} data-testid={`sort-${field}`}>
          {t(label)}<Icon aria-hidden="true" className="!size-3" />
        </Button>
      </TableHead>
    );
  };

  return (
    <Card className="overflow-hidden">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("User")}</TableHead>
            <TableHead>{t("Plan & Balance")}</TableHead>
            <TableHead className="text-right">{t("Posts")}</TableHead>
            {sortHead("usage", "Usage", true)}
            {sortHead("cost", "Cost", true)}
            {sortHead("joined", "Joined")}
            <TableHead><span className="sr-only">{t("Actions")}</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {users.map(user => {
            const email = user.email || t("No email");
            return (
              <TableRow key={user.id} className="cursor-pointer" onClick={() => onOpen(user.id)} data-testid={`row-user-${user.id}`}>
                <TableCell className="min-w-56 max-w-80">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="max-w-full truncate font-medium" title={email}>{email}</span>
                    {user.is_admin && <Badge>{t("Admin")}</Badge>}
                    {user.is_affiliate && <Badge variant="secondary">{t("Affiliate")}</Badge>}
                    {user.id === currentUserId && <Badge variant="outline">{t("You")}</Badge>}
                  </div>
                  {user.brand_name && <p className="mt-0.5 truncate text-xs text-muted-foreground">{user.brand_name}</p>}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <p>{t(planName(user))}</p>
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {[!user.is_admin && formatBalance(user.balance_micros),
                      user.free_generations_remaining > 0 && `${user.free_generations_remaining} ${t("free")}`,
                      user.referred_by_affiliate_id && t("Referred")].filter(Boolean).join(" · ")}
                  </p>
                </TableCell>
                <TableCell className="text-right tabular-nums">{user.post_count}</TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">
                  <p>{formatTokens(user.total_tokens)}</p>
                  <p className="text-xs text-muted-foreground">{user.generate_count} {t("img")} · {user.edit_count} {t("edits")}</p>
                </TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">
                  <p>{formatCost(user.total_cost_usd_micros)}</p>
                  <p className="text-xs text-muted-foreground">{t("billed")} {formatCost(user.total_charged_amount_micros)}</p>
                </TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">{new Date(user.created_at).toLocaleDateString(dateLocale(language))}</TableCell>
                <TableCell className="text-right">
                  <Button variant="ghost" size="sm" aria-label={`${t("Manage")}: ${email}`} data-testid={`button-open-user-${user.id}`}
                    onClick={event => { event.stopPropagation(); onOpen(user.id); }}>
                    {t("Manage")}<ChevronRight aria-hidden="true" />
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}
