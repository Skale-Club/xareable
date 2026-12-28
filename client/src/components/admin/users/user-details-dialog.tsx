import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Image as ImageIcon, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DetailList } from "@/components/ui/detail-list";
import { EmptyState } from "@/components/ui/empty-state";
import { FormField, SettingRow } from "@/components/ui/form-field";
import { MediaThumb } from "@/components/ui/media-thumb";
import { OptionSelect } from "@/components/ui/option-select";
import { LoadingState } from "@/components/ui/spinner";
import { StatCard } from "@/components/ui/stat-card";
import { Switch } from "@/components/ui/switch";
import { useAdminMutation } from "@/hooks/admin/use-admin-mutation";
import { useTranslation } from "@/hooks/useTranslation";
import { adminFetch, formatBalance, formatCost, formatTokens } from "@/lib/admin";
import type { AdminUser, UserPost } from "@/lib/admin/types";
import { dateLocale } from "@/lib/locale";
import { GenerationStatus } from "../generation-status";
import { LoadError } from "../load-error";
import { PostDetailsDialog } from "./post-details-dialog";
import { planName } from "./users-table";

const commissions = [10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 90, 100];
const refresh = [["/api/admin/users"]] as const;

function UserAccess({ user, isSelf, affiliates, onDeleted }: { user: AdminUser; isSelf: boolean; affiliates: readonly AdminUser[]; onDeleted: () => void }) {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const url = `/api/admin/users/${user.id}`;
  const setAdmin = useAdminMutation<boolean>({ request: is_admin => ["PATCH", `${url}/admin`, { is_admin }], refresh, success: "Admin status updated" });
  const setAffiliate = useAdminMutation<boolean>({ request: is_affiliate => ["PATCH", `${url}/affiliate`, { is_affiliate }], refresh, success: "Affiliate status updated" });
  const setReferrer = useAdminMutation<string | null>({
    request: affiliate_user_id => ["PATCH", `${url}/referrer`, { affiliate_user_id }], refresh, success: "Referrer updated",
  });
  const setCommission = useAdminMutation<number>({
    request: commission_share_percent => ["PATCH", `${url}/affiliate-commission`, { commission_share_percent }], refresh, success: "Affiliate commission updated",
  });
  const remove = useAdminMutation({
    request: () => ["DELETE", url], refresh, success: "User deleted", failure: "Failed to delete user", onSuccess: onDeleted,
  });
  const busy = [setAdmin, setAffiliate, setReferrer, setCommission, remove].some(mutation => mutation.isPending);
  const referrers = affiliates.filter(affiliate => affiliate.id !== user.id);

  return (
    <div className="space-y-field">
      {!isSelf && (
        <div className="grid gap-3 sm:grid-cols-2">
          <SettingRow label={t("Affiliate")} htmlFor="user-affiliate" hint={t("Earns commission on the people they refer")}>
            <Switch id="user-affiliate" checked={user.is_affiliate} disabled={busy} onCheckedChange={next => setAffiliate.mutate(next)}
              data-testid={`button-toggle-affiliate-${user.id}`} />
          </SettingRow>
          <SettingRow label={t("Administrator")} htmlFor="user-admin" hint={t("Full access to this administration area")}>
            <Switch id="user-admin" checked={user.is_admin} disabled={busy} onCheckedChange={next => setAdmin.mutate(next)}
              data-testid={`button-toggle-admin-${user.id}`} />
          </SettingRow>
        </div>
      )}
      <div className="grid gap-x-4 gap-y-field sm:grid-cols-2">
        {!user.is_admin && (
          <FormField label={t("Referrer")} htmlFor="user-referrer">
            <OptionSelect id="user-referrer" value={user.referred_by_affiliate_id ?? "none"} disabled={busy || referrers.length === 0}
              onChange={next => setReferrer.mutate(next === "none" ? null : next)}
              options={[{ value: "none", label: t("No referrer") }, ...referrers.map(affiliate => ({ value: affiliate.id, label: affiliate.email ?? affiliate.id }))]} />
          </FormField>
        )}
        {user.is_affiliate && (
          <FormField label={t("Commission Share %")} htmlFor="user-commission">
            <OptionSelect id="user-commission" value={String(user.affiliate_commission_share_percent ?? 50)} disabled={busy}
              onChange={next => setCommission.mutate(Number(next))} options={commissions.map(value => ({ value: String(value), label: `${value}%` }))} />
          </FormField>
        )}
      </div>
      {!isSelf && (
        <Button type="button" variant="outline" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => setConfirming(true)}
          data-testid={`button-delete-user-${user.id}`}>
          <Trash2 aria-hidden="true" />{t("Delete user")}
        </Button>
      )}
      <ConfirmDialog open={confirming} destructive pending={remove.isPending} onClose={() => setConfirming(false)} onConfirm={() => remove.mutate()}
        title={t("Delete User")} confirmLabel={t("Delete")} testId={`button-confirm-delete-user-${user.id}`}
        description={<>{t("This will permanently delete")} <strong>{user.email}</strong> {t("and all their data. This action cannot be undone.")}</>} />
    </div>
  );
}

/** Everything about one user: account, permissions and posts. */
export function UserDetailsDialog({ user, isSelf, affiliates, onClose }: {
  user: AdminUser | null;
  isSelf: boolean;
  affiliates: readonly AdminUser[];
  onClose: () => void;
}) {
  const { t, language } = useTranslation();
  const [openPost, setOpenPost] = useState<string | null>(null);
  const { data, isLoading, error } = useQuery<{ posts: UserPost[] }>({
    queryKey: ["/api/admin/users", user?.id, "posts"],
    queryFn: () => adminFetch(`/api/admin/users/${user?.id}/posts`),
    enabled: Boolean(user),
  });
  if (!user) return null;

  const posts = data?.posts ?? [];
  const viewable = posts.filter(post => post.status !== "failed");
  const date = (value: string | null) => value ? new Date(value).toLocaleDateString(dateLocale(language)) : "—";

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-w-3xl">
        <DialogHeader className="pr-8">
          <DialogTitle className="break-words">{user.email || t("No email")}</DialogTitle>
          <DialogDescription>{user.brand_name || t("No brand")}</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <StatCard label={t("Balance")} value={formatBalance(user.balance_micros)} sub={t(planName(user))} />
          <StatCard label={t("Free")} value={user.free_generations_remaining} sub={t("generations left")} />
          <StatCard label={t("Tokens")} value={formatTokens(user.total_tokens)} sub={`${user.generate_count} ${t("img")} · ${user.edit_count} ${t("edits")}`} />
          <StatCard label={t("Cost")} value={formatCost(user.total_cost_usd_micros)} sub={`${t("billed")} ${formatCost(user.total_charged_amount_micros)}`} />
        </div>

        <UserAccess key={user.id} user={user} isSelf={isSelf} affiliates={affiliates} onDeleted={onClose} />

        <section className="mt-4 space-y-label">
          <h3 className="section-title">{t("Account")}</h3>
          <DetailList items={[
            { label: t("Joined"), value: date(user.created_at) },
            { label: t("Last sign-in"), value: date(user.last_sign_in_at) },
            { label: t("Sign-in methods"), value: [...(user.auth_providers.length ? user.auth_providers : [user.auth_provider]), user.has_password && t("Password set")].filter(Boolean).join(", ") },
            { label: t("Text Models"), value: user.text_models?.join(", ") || "—" },
            { label: t("Image Models"), value: user.image_models?.join(", ") || "—" },
          ]} />
        </section>

        <section className="mt-4 min-w-0 space-y-4">
          <h3 className="section-title">{t("Posts")}{posts.length > 0 && <span className="ml-2 font-normal text-muted-foreground">{posts.length}</span>}</h3>
          {isLoading ? <LoadingState />
            : error ? <LoadError title={t("Failed to load this user's posts.")} error={error} />
            : !posts.length ? <EmptyState compact icon={ImageIcon} title={t("This user hasn't created any posts yet.")} />
            : (
              <ul className="divide-y divide-card-border border-y border-card-border">
                {posts.map(post => {
                  const failed = post.status === "failed";
                  return (
                    <li key={post.id} className="flex items-center gap-3 py-3">
                      <MediaThumb images={post.content_type === "video" ? [post.thumbnail_url] : [post.thumbnail_url, post.image_url]}
                        videoUrl={post.content_type === "video" ? post.image_url : null} />
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 break-words text-sm" title={post.original_prompt ?? undefined}>{post.original_prompt || t("No prompt")}</p>
                        {failed && <p className="mt-0.5 line-clamp-2 break-words text-xs text-destructive">{post.error_message}</p>}
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {date(post.created_at)} · {post.version_count} {t("edits")} · {formatTokens(post.total_tokens)} {t("tokens")} · {formatCost(post.total_cost_usd_micros)}
                        </p>
                      </div>
                      {failed ? <GenerationStatus failed /> : <Button variant="outline" size="sm" onClick={() => setOpenPost(post.id)}>{t("View")}</Button>}
                    </li>
                  );
                })}
              </ul>
            )}
        </section>
        <PostDetailsDialog posts={viewable} openId={openPost} onOpen={setOpenPost} />
      </DialogContent>
    </Dialog>
  );
}
