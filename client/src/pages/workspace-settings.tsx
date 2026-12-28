import { BrandColorsEditor } from "@/components/brand-colors-editor";
import { FormField } from "@/components/ui/form-field";
import { LoadingState } from "@/components/ui/spinner";
import { EmptyState } from "@/components/ui/empty-state";
import { SaveButton } from "@/components/ui/save-button";
import { SettingsPanel, SettingsSection } from "@/components/ui/settings-panel";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CircleAlert, Lock, Users } from "lucide-react";
import { useSearch } from "wouter";
import { getSettingsNavGroups, resolveSettingsSection, SettingsPageLayout } from "@/components/settings-page-layout";
import { Button } from "@/components/ui/button";
import { WorkspaceLogoSettings } from "@/components/workspace-logo-settings";
import { WorkspaceMembersDialog } from "@/components/workspace-members-dialog";
import { WorkspaceMcpSettings } from "@/components/workspace-mcp-settings";
import { WorkspaceZernioSettings } from "@/components/workspace-zernio-settings";
import { useWorkspaceGeneration, WorkspaceGenerationPolicyPanel, WorkspaceGenerationSettingsPanel } from "@/components/workspace-generation";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { useAuth } from "@/lib/auth";
import { queryClient } from "@/lib/queryClient";
import { platformWorkspacesQueryKey, useWorkspace, workspacesQueryKey, workspaceRequest, type WorkspaceSummary } from "@/lib/workspace";
import { ContentLanguageSelect } from "@/components/ui/ContentLanguageSelect";
import { roleCan } from "@shared/workspace-permissions";
import { workspaceSettingsSchema, type WorkspaceSettings } from "@shared/workspace-settings";

export default function WorkspaceSettingsPage({ workspace }: { workspace: WorkspaceSummary }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { user, session } = useAuth();
  const { isPlatformAdmin } = useWorkspace();
  const search = useSearch();
  const [draft, setDraft] = useState<WorkspaceSettings>();
  const [peopleOpen, setPeopleOpen] = useState(false);
  const userId = user?.id ?? "";
  const accessToken = session?.access_token ?? "";
  const url = `/api/workspaces/${workspace.id}/settings`;
  const queryKey = [url, userId] as const;
  const canEdit = roleCan(workspace.role, "edit_settings");
  const generation = useWorkspaceGeneration(workspace.id, accessToken, userId);
  const canSeeGeneration = isPlatformAdmin || !!generation.data?.sources.length || (canEdit && generation.data?.own_key_enabled);
  const groups = getSettingsNavGroups({ company: true, generation: canSeeGeneration });
  const section = resolveSettingsSection(search, groups);

  const { data, error, isPending, refetch } = useQuery({
    queryKey,
    queryFn: async ({ signal }) => workspaceSettingsSchema.parse(
      await workspaceRequest<WorkspaceSettings>(accessToken, "GET", url, { signal }),
    ),
    enabled: Boolean(accessToken),
    refetchOnWindowFocus: true,
    staleTime: 0,
  });

  useEffect(() => {
    const status = (error as (Error & { status?: number }) | null)?.status;
    if (status === 403 || status === 404) {
      void queryClient.invalidateQueries({ queryKey: workspacesQueryKey(userId) });
    }
  }, [error, userId]);

  const save = useMutation({
    mutationFn: async (value: WorkspaceSettings) => workspaceSettingsSchema.parse(
      await workspaceRequest<WorkspaceSettings>(accessToken, "PUT", url, { body: value }),
    ),
    onSuccess: async (value) => {
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData(queryKey, value);
      void queryClient.invalidateQueries({ queryKey: workspacesQueryKey(userId) });
      void queryClient.invalidateQueries({ queryKey: platformWorkspacesQueryKey(userId) });
      setDraft(undefined);
      toast({ title: t("Workspace settings saved.") });
    },
    onError: (failure: Error) => {
      toast({ title: t("Could not save workspace settings."), description: failure.message, variant: "destructive" });
    },
  });

  const settings = draft ?? data;
  useUnsavedChanges(save.isPending || Boolean(draft && JSON.stringify(draft) !== JSON.stringify(data)));
  const locked = !canEdit || save.isPending;
  const setField = <Field extends keyof WorkspaceSettings>(field: Field, value: WorkspaceSettings[Field]) => {
    setDraft((current) => {
      const source = current ?? data;
      return source && { ...source, [field]: value };
    });
  };

  return (
    <>
      <SettingsPageLayout
        testId="workspace-settings-page"
        eyebrow={t("Workspace settings")}
        title={data?.name ?? workspace.name}
        groups={groups}
        activeSection={section}
        headerAction={roleCan(workspace.role, "manage_members") && (
          <Button variant="outline" onClick={() => setPeopleOpen(true)}>
            <Users aria-hidden="true" />
            {t("Manage people")}
          </Button>
        )}
      >
        {section === "generation" ? (
          <SettingsPanel>
            {isPlatformAdmin && (
              <SettingsSection id="workspace-generation-policy" title={t("Generation access")} description={t("Manage this company's generation sources.")}>
                <WorkspaceGenerationPolicyPanel workspaceId={workspace.id} token={accessToken} userId={userId} />
              </SettingsSection>
            )}
            {generation.data && (generation.data.sources.length > 0 || generation.data.own_key_enabled) && (
              <WorkspaceGenerationSettingsPanel workspaceId={workspace.id} token={accessToken} settings={generation.data} canEdit={canEdit} />
            )}
          </SettingsPanel>
        ) : section === "logo" ? (
          <WorkspaceLogoSettings workspace={workspace} canEdit={canEdit} />
        ) : section === "mcp" ? (
          <WorkspaceMcpSettings key={workspace.id} workspaceId={workspace.id} canWrite={roleCan(workspace.role, "create_content")}
            canPublish={roleCan(workspace.role, "publish")} />
        ) : section === "social" ? (
          canEdit ? <WorkspaceZernioSettings key={workspace.id} workspaceId={workspace.id} />
            : <EmptyState compact icon={Lock} title={t("Workspace owners and managers can configure Zernio.")} />
        ) : isPending ? <LoadingState /> : error || !settings ? (
          <EmptyState icon={CircleAlert} title={<span role="alert">{error?.message ?? t("Could not load workspace settings.")}</span>}
            action={<Button variant="outline" onClick={() => void refetch()}>{t("Retry")}</Button>} />
        ) : (
          <form className="space-y-field" onSubmit={(event) => {
            event.preventDefault();
            if (!canEdit || !draft || save.isPending) return;
            const parsed = workspaceSettingsSchema.safeParse(draft);
            if (!parsed.success) {
              toast({
                title: t("Could not save workspace settings."),
                description: parsed.error.issues[0]?.message,
                variant: "destructive",
              });
              return;
            }
            save.mutate(parsed.data);
          }}>
            <SettingsPanel>
              {section === "info" && <>
                <SettingsSection id="workspace-details" title={t("Company details")}>
                  <div className="grid gap-x-4 gap-y-field sm:grid-cols-2">
                    <FormField label={t("Company name")} htmlFor="workspace-settings-name">
                      <Input id="workspace-settings-name" value={settings.name} onChange={(event) => setField("name", event.target.value)} minLength={2} maxLength={120} readOnly={locked} required />
                    </FormField>
                    <FormField label={t("Industry")} htmlFor="workspace-settings-industry">
                      <Input id="workspace-settings-industry" value={settings.company_type} onChange={(event) => setField("company_type", event.target.value)} maxLength={120} readOnly={locked} />
                    </FormField>
                    <FormField label={t("Company website")} htmlFor="workspace-settings-website" className="sm:col-span-2">
                      <Input id="workspace-settings-website" type="url" value={settings.website_url} onChange={(event) => setField("website_url", event.target.value)} maxLength={500} readOnly={locked} />
                    </FormField>
                  </div>
                </SettingsSection>
                <SettingsSection id="workspace-preferences" title={t("Preferences")}>
                  <div className="grid gap-x-4 gap-y-field sm:grid-cols-2">
                    <ContentLanguageSelect id="workspace-settings-language" value={settings.language} disabled={locked}
                      onChange={language => setField("language", language)} />
                    <FormField label={t("Time zone")} htmlFor="workspace-settings-timezone">
                      <Input id="workspace-settings-timezone" value={settings.timezone} onChange={event => setField("timezone", event.target.value)} maxLength={100} readOnly={locked} required />
                    </FormField>
                  </div>
                </SettingsSection>
              </>}
              {section === "colors" && (
                <SettingsSection id="workspace-colors" title={t("Brand colors")} description={t("Colors used in your AI-generated posts (up to 4)")}>
                  <BrandColorsEditor colors={settings.brand_colors} min={0} disabled={locked} onChange={colors => setField("brand_colors", colors)} />
                </SettingsSection>
              )}
              {section === "style" && (
                <SettingsSection id="workspace-style" title={t("Visual Style")} description={t("Describe your visual style in words — used as context in AI generation")}>
                  <Textarea id="workspace-settings-style" aria-labelledby="workspace-style" value={settings.style_description} className="min-h-32"
                    onChange={(event) => setField("style_description", event.target.value)} maxLength={1400} readOnly={locked} />
                </SettingsSection>
              )}
            </SettingsPanel>
            {canEdit && (
              <div className="flex justify-end">
                <SaveButton pending={save.isPending} disabled={!draft} data-testid="button-save-workspace-settings">{t("Save changes")}</SaveButton>
              </div>
            )}
          </form>
        )}
      </SettingsPageLayout>
      <WorkspaceMembersDialog workspaceId={peopleOpen ? workspace.id : null}
        workspaceName={settings?.name ?? workspace.name} onClose={() => setPeopleOpen(false)} />
    </>
  );
}
