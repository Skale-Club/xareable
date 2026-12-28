import { FormField } from "@/components/ui/form-field";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { LoadingState } from "@/components/ui/spinner";
import { EntityAvatar } from "@/components/ui/entity-avatar";
import { IconAction } from "@/components/ui/icon-action";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Mail, Trash2 } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { queryClient } from "@/lib/queryClient";
import { useAuth } from "@/lib/auth";
import { OptionSelect } from "@/components/ui/option-select";
import { platformWorkspacesQueryKey, roleLabels, workspacesQueryKey, workspaceRequest } from "@/lib/workspace";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { WORKSPACE_ROLES, type WorkspaceRole } from "@shared/schema";

type MembersResponse = {
  members: { user_id: string; role: WorkspaceRole; email: string | null }[];
  invites: { id: string; email: string; role: WorkspaceRole; expires_at: string }[];
};

type Props = {
  workspaceId: string | null;
  workspaceName: string;
  onClose: () => void;
};

/** Owner (and platform staff) view of one company's people: members, invites, roles. */
export function WorkspaceMembersDialog(props: Props) {
  return props.workspaceId ? <Members key={props.workspaceId} {...props} /> : null;
}

function Members({ workspaceId, workspaceName, onClose }: Props) {
  const { t, language } = useTranslation();
  const { toast } = useToast();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<WorkspaceRole>("creator");
  const [removal, setRemoval] = useState<{ kind: "member" | "invite"; id: string; label: string }>();
  const { session, user } = useAuth();
  const userId = user?.id ?? "";
  const accessToken = session?.access_token ?? "";
  const url = `/api/workspaces/${workspaceId}/members`;
  const queryKey = [url, userId] as const;

  const { data, isLoading, error, refetch, isFetching } = useQuery<MembersResponse>({
    queryKey,
    queryFn: ({ signal }) => workspaceRequest<MembersResponse>(accessToken, "GET", url, { signal }),
    enabled: Boolean(workspaceId && userId && accessToken),
    staleTime: 0,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: platformWorkspacesQueryKey(userId) });
    void queryClient.invalidateQueries({ queryKey: workspacesQueryKey(userId) });
    return queryClient.invalidateQueries({ queryKey });
  };
  const onError = (err: Error) => toast({ title: t("Something went wrong"), description: err.message, variant: "destructive" });

  const invite = useMutation({
    mutationFn: () => workspaceRequest<{ status: "added" | "invited" }>(
      accessToken, "POST", `/api/workspaces/${workspaceId}/invites`, { body: { email, role } },
    ),
    onSuccess: (result) => {
      setEmail("");
      toast({ title: result.status === "added" ? t("Member added") : t("Invite saved — it applies when they sign in") });
      return refresh();
    },
    onError,
  });

  const changeRole = useMutation({
    mutationFn: ({ userId, nextRole }: { userId: string; nextRole: WorkspaceRole }) =>
      workspaceRequest(accessToken, "PATCH", `${url}/${userId}`, { body: { role: nextRole } }),
    onSuccess: refresh,
    onError,
  });

  const remove = useMutation({
    mutationFn: (target: NonNullable<typeof removal>) => workspaceRequest(accessToken, "DELETE",
      target.kind === "member" ? `${url}/${target.id}` : `/api/workspaces/${workspaceId}/invites/${target.id}`),
    onSuccess: async () => {
      await refresh();
      setRemoval(undefined);
    },
  });
  const busy = invite.isPending || changeRole.isPending || remove.isPending;
  const confirmDiscard = useUnsavedChanges(busy || Boolean(email.trim()));
  const removalLabel = removal?.kind === "member" ? t("Remove member") : t("Cancel invite");

  const roleSelect = (value: WorkspaceRole, onChange: (next: WorkspaceRole) => void, testId: string) => (
    <OptionSelect value={value} disabled={busy} onChange={onChange} label={t("Role")} className="w-36 shrink-0" testId={testId}
      options={WORKSPACE_ROLES.map(option => ({ value: option, label: t(roleLabels[option]) }))} />
  );

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy && !removal && confirmDiscard()) onClose(); }}>
      <DialogContent showCloseButton={!busy} className="max-w-xl" data-testid="workspace-members-dialog">
        <DialogHeader>
          <DialogTitle>{t("People in")} {workspaceName}</DialogTitle>
          <DialogDescription>
            {t("Owners manage who can see and work in this company. People you invite by email join the first time they sign in.")}
          </DialogDescription>
        </DialogHeader>

        <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
          event.preventDefault();
          if (email.includes("@") && !busy) invite.mutate();
        }}>
          <FormField label={t("Email")} htmlFor="invite-email" className="min-w-48 flex-1">
            <Input id="invite-email" type="email" value={email} disabled={busy} onChange={(event) => setEmail(event.target.value)} placeholder="name@company.com" />
          </FormField>
          {roleSelect(role, setRole, "select-invite-role")}
          <Button type="submit" disabled={!email.includes("@") || busy} data-testid="button-invite-member">
            {t("Add")}
          </Button>
        </form>

        {isLoading ? <LoadingState /> : error ? (
          <div>
            <p role="alert" className="text-sm text-destructive">{t(error.message)}</p>
            <Button variant="outline" disabled={isFetching} onClick={() => void refetch()}>{t("Retry")}</Button>
          </div>
        ) : (
          <ul className="divide-y divide-card-border border-t border-card-border" data-testid="workspace-member-list">
            {(data?.members || []).map((member) => (
              <li key={member.user_id} className="flex flex-wrap items-center gap-3 py-3">
                <EntityAvatar name={member.email || "?"} size="sm" round />
                <span className="min-w-0 flex-[1_1_10rem]">
                  <span className="block truncate text-sm font-medium">{member.email || member.user_id}</span>
                  {member.user_id === userId && <span className="block text-xs text-muted-foreground">{t("You")}</span>}
                </span>
                {roleSelect(member.role, (nextRole) => changeRole.mutate({ userId: member.user_id, nextRole }), `select-role-${member.user_id}`)}
                <IconAction icon={Trash2} label={t("Remove member")} disabled={busy}
                  onClick={() => setRemoval({ kind: "member", id: member.user_id, label: member.email || member.user_id })} />
              </li>
            ))}
            {(data?.invites || []).map((pending) => (
              <li key={pending.id} className="flex flex-wrap items-center gap-3 py-3">
                <EntityAvatar name={pending.email} icon={Mail} size="sm" round className="bg-transparent ring-1 ring-inset ring-border" />
                <span className="min-w-0 flex-[1_1_10rem]">
                  <span className="block truncate text-sm font-medium">{pending.email}</span>
                  <span className="block text-xs text-muted-foreground">
                    {Date.parse(pending.expires_at) <= Date.now() ? t("Expired") : `${t("Waiting to sign in")} · ${t("Expires")}`}{" "}
                    <time dateTime={pending.expires_at}>{new Date(pending.expires_at).toLocaleString(language, {
                      dateStyle: "medium", timeStyle: "long",
                    })}</time>
                  </span>
                </span>
                <span className="w-36 shrink-0 px-3 text-sm text-muted-foreground">{t(roleLabels[pending.role])}</span>
                <IconAction icon={Trash2} label={t("Cancel invite")} disabled={busy}
                  onClick={() => setRemoval({ kind: "invite", id: pending.id, label: pending.email })} />
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
      <ConfirmDialog open={Boolean(removal)} pending={busy} destructive title={removalLabel} confirmLabel={removalLabel}
        description={<span className="break-words">{removal?.label} · {workspaceName}</span>}
        onClose={() => { remove.reset(); setRemoval(undefined); }}
        onConfirm={() => { if (removal && !busy) remove.mutate(removal); }}>
        {remove.isError && <p role="alert" className="text-sm text-destructive">{t(remove.error.message)}</p>}
      </ConfirmDialog>
    </Dialog>
  );
}
