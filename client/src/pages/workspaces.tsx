import { FormField } from "@/components/ui/form-field";
import { LoadingState } from "@/components/ui/spinner";
import { EntityAvatar } from "@/components/ui/entity-avatar";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Page, PageHeader } from "@/components/ui/page";
import { useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRight, Building2, Plus, Sparkles, Users } from "lucide-react";
import { useLocation } from "wouter";
import { useTranslation } from "@/hooks/useTranslation";
import { queryClient } from "@/lib/queryClient";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { platformWorkspacesQueryKey, roleLabels, useWorkspace, workspaceRequest, type WorkspaceSummary } from "@/lib/workspace";
import { WorkspaceMembersDialog } from "@/components/workspace-members-dialog";
import { WorkspaceGenerationPolicyPanel } from "@/components/workspace-generation";
import { ContentLanguageSelect } from "@/components/ui/ContentLanguageSelect";
import type { SupportedLanguage } from "@shared/schema";
import { canManageMembers } from "@shared/workspace-permissions";

type PlatformCompany = Omit<WorkspaceSummary, "role"> & { member_count: number; owners: string[] };

const gridClass = "grid gap-4 sm:grid-cols-2 2xl:grid-cols-3";

function WorkspaceCard({ name, logoUrl, detail, owners = [], official = false, current = false, actions, onOpen, testId, openTestId }: {
  name: string;
  logoUrl?: string | null;
  detail: string;
  owners?: string[];
  official?: boolean;
  current?: boolean;
  actions?: ReactNode;
  onOpen?: () => void;
  testId: string;
  openTestId?: string;
}) {
  const { t } = useTranslation();
  return (
    <Card className="flex flex-col" data-testid={testId}>
      <div className="flex flex-1 items-start gap-4 p-5">
        <EntityAvatar name={name} src={logoUrl} size="lg" />
        <div className="min-w-0 flex-1">
          <h2 className="section-title break-words">{name}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{detail}</p>
          {owners.length > 0 && <p className="mt-0.5 truncate text-xs text-muted-foreground" title={owners.join(", ")}>{owners.join(", ")}</p>}
        </div>
        {official ? <Badge variant="success">{t("Skale Club")}</Badge> : current && <Badge variant="secondary">{t("Open now")}</Badge>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-card-border px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-1">{actions}</div>
        {onOpen && (
          <Button size="sm" variant="secondary" onClick={onOpen} aria-label={`${t("Open workspace")}: ${name}`} data-testid={openTestId}>
            {t("Open")}<ArrowRight aria-hidden="true" />
          </Button>
        )}
      </div>
    </Card>
  );
}

export default function WorkspacesPage({ administration = false }: { administration?: boolean }) {
  const { t, language: interfaceLanguage } = useTranslation();
  const { session, user } = useAuth();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { activeWorkspace, selectWorkspace, schemaReady, workspaces, isPlatformAdmin, canCreateCompany, reloadWorkspaces } = useWorkspace();
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [language, setLanguage] = useState<SupportedLanguage>(interfaceLanguage);
  const [timezone, setTimezone] = useState("");
  const [managing, setManaging] = useState<{ id: string; name: string } | null>(null);
  const [generationPolicy, setGenerationPolicy] = useState<PlatformCompany | null>(null);
  const adminQueryKey = platformWorkspacesQueryKey(user?.id ?? "");
  const accessToken = session?.access_token ?? "";
  const { data: platform, error: platformError, isLoading: platformLoading } = useQuery({
    queryKey: adminQueryKey,
    queryFn: ({ signal }) => workspaceRequest<{ workspaces: PlatformCompany[]; schemaReady: boolean }>(
      accessToken, "GET", "/api/admin/workspaces", { signal },
    ),
    enabled: administration && isPlatformAdmin && Boolean(accessToken),
  });

  const createWorkspace = useMutation({
    mutationFn: () => workspaceRequest<{ workspace: WorkspaceSummary; ownerStatus: string }>(
      accessToken,
      "POST",
      "/api/workspaces",
      { body: {
        name: name.trim(),
        ...(slug.trim() ? { slug: slug.trim() } : {}),
        owner_email: ownerEmail.trim(),
        language,
        timezone: timezone.trim(),
      } },
    ),
    onSuccess: (result) => {
      void reloadWorkspaces();
      void queryClient.invalidateQueries({ queryKey: adminQueryKey });
      setCreateOpen(false);
      setName("");
      setSlug("");
      toast({
        title: t("Company created"),
        description: result.ownerStatus === "invited" ? t("The owner joins the first time they sign in.") : undefined,
      });
    },
    onError: (error: Error) => {
      toast({ title: t("Could not create company"), description: error.message, variant: "destructive" });
    },
  });

  function openWorkspace(workspace?: WorkspaceSummary) {
    if (selectWorkspace(workspace?.id ?? null)) {
      setLocation("/dashboard");
    }
  }

  const memberships = new Map(workspaces.map((workspace) => [workspace.id, workspace]));

  return (
    <Page testId="workspaces-page">
      <PageHeader title={t("Workspaces")} actions={administration && canCreateCompany && (
        <Button onClick={() => {
          setOwnerEmail(user?.email ?? "");
          setLanguage(interfaceLanguage);
          setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone);
          setCreateOpen(true);
        }} disabled={!schemaReady} data-testid="button-create-workspace">
          <Plus aria-hidden="true" />
          {t("New company")}
        </Button>
      )} />

      {!schemaReady && (
        <Alert variant="warning">
          <Building2 />
          <AlertDescription>{t("Workspace setup is waiting for the platform migration. No workspace data has been created yet.")}</AlertDescription>
        </Alert>
      )}

      {!administration && (
        <div className={gridClass}>
          {!workspaces.some((workspace) => workspace.kind === "personal") && (
            <WorkspaceCard testId="workspace-card-personal" name={t("Personal workspace")} detail={t("Personal workspace")}
              onOpen={() => openWorkspace()} />
          )}
          {workspaces.map((workspace) => (
            <WorkspaceCard key={workspace.id} testId={`workspace-card-${workspace.slug}`} name={workspace.name} logoUrl={workspace.logo_url}
              detail={workspace.kind === "personal" ? t("Personal workspace") : t(roleLabels[workspace.role])}
              current={activeWorkspace?.id === workspace.id}
              onOpen={() => openWorkspace(workspace)} openTestId={`button-select-workspace-${workspace.slug}`}
              actions={workspace.kind === "company" && canManageMembers({ role: workspace.role, isPlatformAdmin: false }) && (
                <Button size="sm" variant="ghost" onClick={() => setManaging({ id: workspace.id, name: workspace.name })}
                  data-testid={`button-people-${workspace.slug}`}>
                  <Users aria-hidden="true" />{t("People")}
                </Button>
              )} />
          ))}
        </div>
      )}

      {administration && isPlatformAdmin && (
        <div data-testid="platform-companies">
          {platformLoading ? <LoadingState label={t("Loading workspaces…")} />
            : platformError ? <Alert variant="destructive">{platformError.message}</Alert>
            : !platform?.workspaces.length ? <EmptyState icon={Building2} title={t("No companies yet.")} />
            : (
              <div className={gridClass}>
                {platform.workspaces.map((company) => {
                  const membership = memberships.get(company.id);
                  return (
                    <WorkspaceCard key={company.id} testId={`platform-company-${company.slug}`} name={company.name}
                      logoUrl={company.logo_url} official={company.is_skale_club} current={activeWorkspace?.id === company.id}
                      detail={`${company.member_count} ${t(company.member_count === 1 ? "person" : "people")}`}
                      owners={company.owners}
                      onOpen={membership && (() => openWorkspace(membership))} openTestId={`button-switch-${company.slug}`}
                      actions={<>
                        {membership?.role === "owner" && (
                          <Button size="sm" variant="ghost" aria-label={t("Manage people")}
                            onClick={() => setManaging({ id: company.id, name: company.name })}>
                            <Users aria-hidden="true" />{t("People")}
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" onClick={() => setGenerationPolicy(company)}>
                          <Sparkles aria-hidden="true" />{t("Generation")}
                        </Button>
                      </>} />
                  );
                })}
              </div>
            )}
        </div>
      )}

      <WorkspaceMembersDialog
        key={managing?.id}
        workspaceId={managing?.id ?? null}
        workspaceName={managing?.name ?? ""}
        onClose={() => setManaging(null)}
      />

      <Dialog open={Boolean(generationPolicy && isPlatformAdmin)} onOpenChange={open => { if (!open) setGenerationPolicy(null); }}>
        {generationPolicy && isPlatformAdmin && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{generationPolicy.name}</DialogTitle>
              <DialogDescription>{t("Manage this company's generation sources.")}</DialogDescription>
            </DialogHeader>
            <WorkspaceGenerationPolicyPanel key={generationPolicy.id} workspaceId={generationPolicy.id}
              token={accessToken} userId={user?.id ?? ""} />
          </DialogContent>
        )}
      </Dialog>

      <Dialog open={createOpen && canCreateCompany} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Create company")}</DialogTitle>
            <DialogDescription>{t("A company workspace keeps its work separate from every other company.")}</DialogDescription>
          </DialogHeader>
          <form className="space-y-field" onSubmit={(event) => {
            event.preventDefault();
            if (canCreateCompany && !createWorkspace.isPending) createWorkspace.mutate();
          }}>
            <FormField label={t("Company name")} htmlFor="workspace-name">
              <Input id="workspace-name" value={name} onChange={(event) => setName(event.target.value)} minLength={2} maxLength={120} required autoFocus />
            </FormField>
            <FormField label={t("Owner email")} htmlFor="workspace-owner">
              <Input id="workspace-owner" type="email" value={ownerEmail} onChange={(event) => setOwnerEmail(event.target.value)} maxLength={254} required />
            </FormField>
            <div className="grid gap-x-4 gap-y-field sm:grid-cols-2">
              <FormField label={t("Content Language")}>
                <ContentLanguageSelect value={language} onChange={setLanguage} label="" />
              </FormField>
              <FormField label={t("Time zone")} htmlFor="new-workspace-timezone">
                <Input id="new-workspace-timezone" value={timezone} onChange={(event) => setTimezone(event.target.value)} placeholder="America/Sao_Paulo" required />
              </FormField>
            </div>
            <FormField label={t("Workspace URL")} htmlFor="workspace-slug" optional hint={t("Made from the company name if blank")}>
              <Input id="workspace-slug" value={slug} onChange={(event) => setSlug(event.target.value)} maxLength={80} />
            </FormField>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>{t("Cancel")}</Button>
              <Button type="submit" disabled={name.trim().length < 2 || !ownerEmail.trim() || !timezone.trim() || createWorkspace.isPending}>
                {createWorkspace.isPending ? t("Creating…") : t("Create company")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Page>
  );
}
