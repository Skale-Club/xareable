import { useLocation } from "wouter";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { confirmNavigation } from "@/hooks/use-unsaved-changes";
import { useTranslation } from "@/hooks/useTranslation";
import { useWorkspace } from "@/lib/workspace";

export function WorkspaceInvitations({ firstVisit = false }: { firstVisit?: boolean }) {
  const { t } = useTranslation();
  const [, navigate] = useLocation();
  const { invitationOffers, invitationCheckFailed, checkingInvitations, dismissInvitations,
    retryInvitations, skipInvitationCheck, selectWorkspace } = useWorkspace();

  if (!invitationOffers.length && !invitationCheckFailed) return null;

  const title = t(invitationOffers.length ? "Company invitations" : "Could not check company invitations.");
  function keepWorkspace() {
    dismissInvitations(invitationOffers.map(offer => offer.id));
    if (firstVisit) skipInvitationCheck();
  }

  const actions = (
    <div className="flex flex-wrap gap-2">
      {invitationOffers.map(({ id, workspace }) => (
        <Button key={id} type="button" variant={firstVisit ? "default" : "outline"} className="h-auto min-w-0 max-w-full whitespace-normal break-all text-left"
          onClick={() => {
            if (!confirmNavigation() || !selectWorkspace(workspace.id)) return;
            dismissInvitations([id]);
            navigate("/dashboard", { state: { workspaceSwitch: true } });
          }}>
          {workspace.name}
        </Button>
      ))}
      {invitationCheckFailed && <Button type="button" variant="outline" disabled={checkingInvitations} onClick={retryInvitations}>{t("Retry")}</Button>}
      {(firstVisit || invitationOffers.length > 0) && (
        <Button type="button" variant="ghost" onClick={keepWorkspace}>{t(firstVisit ? "Set up my personal workspace" : "Keep my current workspace")}</Button>
      )}
    </div>
  );

  if (firstVisit) {
    return (
      <div className="flex min-h-dvh w-full items-center justify-center p-4 sm:p-8">
        <Panel title={title} className="w-full max-w-lg" testId="workspace-invitation-choice"
          description={t(invitationOffers.length ? "Choose an invited company to open its workspace." : "Try checking your invitations again or continue to personal setup.")}>
          {actions}
        </Panel>
      </div>
    );
  }

  return (
    <Alert variant={invitationCheckFailed ? "warning" : "default"} role={invitationCheckFailed ? "alert" : "status"}
      className="mb-2 max-h-40 shrink-0 space-y-2 overflow-y-auto" data-testid="workspace-invitation-banner">
      <p className="font-medium">{title}</p>
      {actions}
    </Alert>
  );
}
