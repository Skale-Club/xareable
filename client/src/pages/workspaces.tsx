import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Building2, Home, Plus, ShieldCheck, Users } from "lucide-react";
import { useLocation } from "wouter";
import { useTranslation } from "@/hooks/useTranslation";
import { queryClient } from "@/lib/queryClient";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { platformWorkspacesQueryKey, useWorkspace, workspaceRequest, type WorkspaceSummary } from "@/lib/workspace";
import { WorkspaceMembersDialog } from "@/components/workspace-members-dialog";
import { WorkspaceGenerationPolicyPanel } from "@/components/workspace-generation";
import { ContentLanguageSelect } from "@/components/ui/ContentLanguageSelect";
import type { SupportedLanguage } from "@shared/schema";
import { canManageMembers } from "@shared/workspace-permissions";

type PlatformCompany = Omit<WorkspaceSummary, "role"> & { member_count: number; owners: string[] };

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
    <div className="flex-1 overflow-auto" data-testid="workspaces-page">
      <div className="mx-auto w-full max-w-6xl p-6">
        <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <h1 className="text-xl font-semibold tracking-tight">{t("Workspaces")}</h1>
          {administration && canCreateCompany && (
            <Button onClick={() => {
              setOwnerEmail(user?.email ?? "");
              setLanguage(interfaceLanguage);
              setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone);
              setCreateOpen(true);
            }} disabled={!schemaReady} className="gap-2" data-testid="button-create-workspace">
              <Plus className="h-4 w-4" />
              {t("New company")}
            </Button>
          )}
        </div>

        {!schemaReady && (
          <Card className="mb-6 border-amber-500/30 bg-amber-500/5">
            <CardContent className="flex gap-3 p-5 text-sm text-muted-foreground">
              <Building2 className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
              <p>{t("Workspace setup is waiting for the platform migration. No workspace data has been created yet.")}</p>
            </CardContent>
          </Card>
        )}

        {!administration && <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {!workspaces.some((workspace) => workspace.kind === "personal") && (
            <Card data-testid="workspace-card-personal">
              <CardHeader>
                <Home className="h-5 w-5 text-violet-400" />
                <CardTitle>{t("Personal workspace")}</CardTitle>
              </CardHeader>
              <CardContent className="flex justify-end">
                <Button size="sm" variant="outline" onClick={() => openWorkspace()}>
                  {t("Open workspace")}
                </Button>
              </CardContent>
            </Card>
          )}
          {workspaces.map((workspace) => (
            <Card key={workspace.id} data-testid={`workspace-card-${workspace.slug}`}>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-400/10">
                    <Building2 className="h-5 w-5 text-violet-400" />
                  </div>
                  <span className="rounded-full bg-muted px-2 py-1 text-xs font-medium capitalize">{t(workspace.role)}</span>
                </div>
                <CardTitle className="pt-3 text-lg">{workspace.name}</CardTitle>
              </CardHeader>
              <CardContent className="flex items-center gap-2 text-sm text-muted-foreground">
                <Users className="h-4 w-4" />
                {workspace.kind === "personal" ? t("Personal workspace") : t("Company workspace")}
              </CardContent>
              <CardContent className="flex justify-end gap-2 px-6 pb-5 pt-0">
                {workspace.kind === "company" && canManageMembers({ role: workspace.role, isPlatformAdmin: false }) && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setManaging({ id: workspace.id, name: workspace.name })}
                    data-testid={`button-people-${workspace.slug}`}
                  >
                    {t("People")}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant={activeWorkspace?.id === workspace.id ? "secondary" : "outline"}
                  onClick={() => openWorkspace(workspace)}
                  data-testid={`button-select-workspace-${workspace.slug}`}
                >
                  {t("Open workspace")}
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>}

        {administration && isPlatformAdmin && (
          <section className="mt-12" data-testid="platform-companies">
            <div className="mb-4 flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-400" />
              <h2 className="text-lg font-semibold">{t("All companies")}</h2>
            </div>
            {platformLoading ? (
              <p className="text-sm text-muted-foreground">{t("Loading workspaces…")}</p>
            ) : platformError ? (
              <p role="alert" className="text-sm text-destructive">{platformError.message}</p>
            ) : !platform?.workspaces.length ? (
              <p className="text-sm text-muted-foreground">{t("No companies yet.")}</p>
            ) : (
              <div className="divide-y rounded-md border">
                {platform.workspaces.map((company) => (
                  <div key={company.id} className="flex flex-wrap items-center gap-3 p-4" data-testid={`platform-company-${company.slug}`}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">
                        {company.name}
                        {company.is_skale_club && <span className="ml-2 rounded-full bg-emerald-400/10 px-2 py-0.5 text-xs text-emerald-400">{t("Skale Club")}</span>}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        /{company.slug} · {company.member_count} {t("people")}
                        {company.owners.length > 0 && ` · ${t("Owner")}: ${company.owners.join(", ")}`}
                      </p>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => setGenerationPolicy(company)}>{t("Generation")}</Button>
                    {memberships.get(company.id)?.role === "owner" && (
                      <Button size="sm" variant="outline" onClick={() => setManaging({ id: company.id, name: company.name })}>
                        {t("Manage people")}
                      </Button>
                    )}
                    {memberships.has(company.id) && (
                      <Button
                        size="sm"
                        variant={activeWorkspace?.id === company.id ? "secondary" : "outline"}
                        onClick={() => openWorkspace(memberships.get(company.id))}
                        data-testid={`button-switch-${company.slug}`}
                      >
                        {t("Open workspace")}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>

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
          <form className="space-y-4" onSubmit={(event) => {
            event.preventDefault();
            if (canCreateCompany && !createWorkspace.isPending) createWorkspace.mutate();
          }}>
            <div className="space-y-2">
              <Label htmlFor="workspace-name">{t("Company name")}</Label>
              <Input id="workspace-name" value={name} onChange={(event) => setName(event.target.value)} minLength={2} maxLength={120} required autoFocus />
            </div>
            <div className="space-y-2">
              <Label htmlFor="workspace-slug">{t("Workspace URL")}</Label>
              <Input id="workspace-slug" value={slug} onChange={(event) => setSlug(event.target.value)} placeholder={t("Optional — made from the company name if blank")} maxLength={80} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="workspace-owner">{t("Owner email")}</Label>
              <Input id="workspace-owner" type="email" value={ownerEmail} onChange={(event) => setOwnerEmail(event.target.value)} maxLength={254} required />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <ContentLanguageSelect value={language} onChange={setLanguage} label={t("Content Language")} />
              <div className="space-y-2">
                <Label htmlFor="new-workspace-timezone">{t("Time zone")}</Label>
                <Input id="new-workspace-timezone" value={timezone} onChange={(event) => setTimezone(event.target.value)} placeholder="America/Sao_Paulo" required />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>{t("Cancel")}</Button>
              <Button type="submit" disabled={name.trim().length < 2 || !ownerEmail.trim() || !timezone.trim() || createWorkspace.isPending}>
                {createWorkspace.isPending ? t("Creating…") : t("Create company")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
