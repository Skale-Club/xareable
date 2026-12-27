import { FormField } from "@/components/ui/form-field";
import { LoadingState } from "@/components/ui/spinner";
import { EntityAvatar } from "@/components/ui/entity-avatar";
import { IconAction } from "@/components/ui/icon-action";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Mail, Trash2 } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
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
export function WorkspaceMembersDialog({ workspaceId, workspaceName, onClose }: Props) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<WorkspaceRole>("creator");
  const { session, user } = useAuth();
  const userId = user?.id ?? "";
  const accessToken = session?.access_token ?? "";
  const url = `/api/workspaces/${workspaceId}/members`;
  const queryKey = [url, userId] as const;

  const { data, isLoading, error } = useQuery<MembersResponse>({
    queryKey,
    queryFn: ({ signal }) => workspaceRequest<MembersResponse>(accessToken, "GET", url, { signal }),
    enabled: Boolean(workspaceId && userId && accessToken),
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey });
    queryClient.invalidateQueries({ queryKey: platformWorkspacesQueryKey(userId) });
    queryClient.invalidateQueries({ queryKey: workspacesQueryKey(userId) });
  };
  const onError = (err: Error) => toast({ title: t("Something went wrong"), description: err.message, variant: "destructive" });

  const invite = useMutation({
    mutationFn: () => workspaceRequest<{ status: "added" | "invited" }>(
      accessToken, "POST", `/api/workspaces/${workspaceId}/invites`, { body: { email, role } },
    ),
    onSuccess: (result) => {
      setEmail("");
      refresh();
      toast({ title: result.status === "added" ? t("Member added") : t("Invite saved — it applies when they sign in") });
    },
    onError,
  });

  const changeRole = useMutation({
    mutationFn: ({ userId, nextRole }: { userId: string; nextRole: WorkspaceRole }) =>
      workspaceRequest(accessToken, "PATCH", `${url}/${userId}`, { body: { role: nextRole } }),
    onSuccess: refresh,
    onError,
  });

  const removeMember = useMutation({
    mutationFn: (userId: string) => workspaceRequest(accessToken, "DELETE", `${url}/${userId}`),
    onSuccess: refresh,
    onError,
  });

  const cancelInvite = useMutation({
    mutationFn: (inviteId: string) => workspaceRequest(accessToken, "DELETE", `/api/workspaces/${workspaceId}/invites/${inviteId}`),
    onSuccess: refresh,
    onError,
  });

  const roleSelect = (value: WorkspaceRole, onChange: (next: WorkspaceRole) => void, testId: string) => (
    <OptionSelect value={value} onChange={onChange} label={t("Role")} className="w-36 shrink-0" testId={testId}
      options={WORKSPACE_ROLES.map(option => ({ value: option, label: t(roleLabels[option]) }))} />
  );

  return (
    <Dialog open={Boolean(workspaceId)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl" data-testid="workspace-members-dialog">
        <DialogHeader>
          <DialogTitle>{t("People in")} {workspaceName}</DialogTitle>
          <DialogDescription>
            {t("Owners manage who can see and work in this company. People you invite by email join the first time they sign in.")}
          </DialogDescription>
        </DialogHeader>

        <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
          event.preventDefault();
          if (email.includes("@") && !invite.isPending) invite.mutate();
        }}>
          <FormField label={t("Email")} htmlFor="invite-email" className="min-w-48 flex-1">
            <Input id="invite-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@company.com" />
          </FormField>
          {roleSelect(role, setRole, "select-invite-role")}
          <Button type="submit" disabled={!email.includes("@") || invite.isPending} data-testid="button-invite-member">
            {t("Add")}
          </Button>
        </form>

        {isLoading ? <LoadingState /> : error ? (
          <p role="alert" className="text-sm text-destructive">{(error as Error).message}</p>
        ) : (
          <ul className="divide-y divide-card-border border-t border-card-border" data-testid="workspace-member-list">
            {(data?.members || []).map((member) => (
              <li key={member.user_id} className="flex items-center gap-3 py-3">
                <EntityAvatar name={member.email || "?"} size="sm" round />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{member.email || member.user_id}</span>
                  {member.user_id === userId && <span className="block text-xs text-muted-foreground">{t("You")}</span>}
                </span>
                {roleSelect(member.role, (nextRole) => changeRole.mutate({ userId: member.user_id, nextRole }), `select-role-${member.user_id}`)}
                <IconAction icon={Trash2} label={t("Remove member")} onClick={() => removeMember.mutate(member.user_id)} />
              </li>
            ))}
            {(data?.invites || []).map((pending) => (
              <li key={pending.id} className="flex items-center gap-3 py-3">
                <EntityAvatar name={pending.email} icon={Mail} size="sm" round className="bg-transparent ring-1 ring-inset ring-border" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{pending.email}</span>
                  <span className="block text-xs text-muted-foreground">{t("Waiting to sign in")}</span>
                </span>
                <span className="w-36 shrink-0 px-3 text-sm text-muted-foreground">{t(roleLabels[pending.role])}</span>
                <IconAction icon={Trash2} label={t("Cancel invite")} onClick={() => cancelInvite.mutate(pending.id)} />
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
