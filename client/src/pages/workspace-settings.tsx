import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus, Users, X } from "lucide-react";
import { useSearch } from "wouter";
import { getSettingsNavGroups, resolveSettingsSection, SettingsPageLayout } from "@/components/settings-page-layout";
import { Button } from "@/components/ui/button";
import { WorkspaceLogoSettings } from "@/components/workspace-logo-settings";
import { WorkspaceMembersDialog } from "@/components/workspace-members-dialog";
import { WorkspaceMcpSettings } from "@/components/workspace-mcp-settings";
import { WorkspaceZernioSettings } from "@/components/workspace-zernio-settings";
import { useWorkspaceGeneration, WorkspaceGenerationPolicyPanel, WorkspaceGenerationSettingsPanel } from "@/components/workspace-generation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ColorPicker } from "@/components/ui/color-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { useAuth } from "@/lib/auth";
import { queryClient } from "@/lib/queryClient";
import { platformWorkspacesQueryKey, useWorkspace, workspacesQueryKey, workspaceRequest, type WorkspaceSummary } from "@/lib/workspace";
import { LANGUAGE_NAMES, SUPPORTED_LANGUAGES } from "@shared/schema";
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
          <div className="space-y-4">
            {isPlatformAdmin && <WorkspaceGenerationPolicyPanel workspaceId={workspace.id} token={accessToken} userId={userId} />}
            {generation.data && (generation.data.sources.length > 0 || generation.data.own_key_enabled) && (
              <WorkspaceGenerationSettingsPanel workspaceId={workspace.id} token={accessToken} settings={generation.data} canEdit={canEdit} />
            )}
          </div>
        ) : section === "logo" ? (
          <WorkspaceLogoSettings workspace={workspace} canEdit={canEdit} />
        ) : section === "mcp" ? (
          <WorkspaceMcpSettings key={workspace.id} workspaceId={workspace.id} canWrite={roleCan(workspace.role, "create_content")}
            canPublish={roleCan(workspace.role, "publish")} />
        ) : section === "social" ? (
          canEdit ? <WorkspaceZernioSettings key={workspace.id} workspaceId={workspace.id} /> : (
            <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">
              {t("Workspace owners and managers can configure Zernio.")}
            </p>
          )
        ) : isPending ? (
          <p role="status" className="text-sm text-muted-foreground">{t("Loading…")}</p>
        ) : error || !settings ? (
          <div className="space-y-3">
            <p role="alert" className="text-sm text-destructive">{error?.message ?? t("Could not load workspace settings.")}</p>
            <Button variant="outline" onClick={() => void refetch()}>{t("Retry")}</Button>
          </div>
        ) : (
          <form className="space-y-5" onSubmit={(event) => {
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
            {section === "info" && (
              <div className="space-y-5">
                <Card>
                  <CardHeader><CardTitle>{t("Company details")}</CardTitle></CardHeader>
                  <CardContent className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="workspace-settings-name">{t("Company name")}</Label>
                      <Input id="workspace-settings-name" value={settings.name} onChange={(event) => setField("name", event.target.value)} minLength={2} maxLength={120} readOnly={!canEdit || save.isPending} required />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="workspace-settings-industry">{t("Industry")}</Label>
                      <Input id="workspace-settings-industry" value={settings.company_type} onChange={(event) => setField("company_type", event.target.value)} maxLength={120} readOnly={!canEdit || save.isPending} />
                    </div>
                    <div className="space-y-2 sm:col-span-2">
                      <Label htmlFor="workspace-settings-website">{t("Company website")}</Label>
                      <Input id="workspace-settings-website" type="url" value={settings.website_url} onChange={(event) => setField("website_url", event.target.value)} maxLength={500} readOnly={!canEdit || save.isPending} />
                    </div>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader><CardTitle>{t("Preferences")}</CardTitle></CardHeader>
                  <CardContent className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="workspace-settings-language">{t("Content Language")}</Label>
                      <select id="workspace-settings-language"
                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-60"
                        value={settings.language}
                        onChange={event => setField("language", event.target.value as WorkspaceSettings["language"])}
                        disabled={!canEdit || save.isPending}>
                        {SUPPORTED_LANGUAGES.map(language => (
                          <option key={language} value={language}>{LANGUAGE_NAMES[language]}</option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="workspace-settings-timezone">{t("Time zone")}</Label>
                      <Input id="workspace-settings-timezone" value={settings.timezone} onChange={event => setField("timezone", event.target.value)} maxLength={100} readOnly={!canEdit || save.isPending} required />
                    </div>
                  </CardContent>
                </Card>
              </div>
            )}
            {section === "colors" && (
              <Card>
                <CardHeader><CardTitle>{t("Brand colors")}</CardTitle></CardHeader>
                <CardContent>
                  <div className="flex flex-wrap gap-3">
                    {settings.brand_colors.map((color, index) => (
                      <div key={index} className="flex items-center gap-1">
                        {canEdit && !save.isPending ? (
                          <>
                            <ColorPicker label={`${t("Color")} ${index + 1}`} value={color} onChange={(newColor) => setField(
                              "brand_colors", settings.brand_colors.map((current, colorIndex) => colorIndex === index ? newColor : current),
                            )} />
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="self-end"
                              onClick={() => setField("brand_colors", settings.brand_colors.filter((_, colorIndex) => colorIndex !== index))}
                              aria-label={`${t("Remove color")} ${index + 1}`}
                            >
                              <X className="h-4 w-4" />
                            </Button>
                          </>
                        ) : (
                          <div className="flex items-center gap-2 text-sm">
                            <span className="size-5 rounded-sm border" style={{ backgroundColor: color }} />
                            {color}
                          </div>
                        )}
                      </div>
                    ))}
                    {canEdit && settings.brand_colors.length < 4 && (
                      <Button type="button" variant="outline" className="self-end gap-2" disabled={save.isPending}
                        onClick={() => setField("brand_colors", [...settings.brand_colors, "#8B5CF6"])}>
                        <Plus className="size-4" />
                        {t("Add color")}
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            )}
            {section === "style" && (
              <Card>
                <CardHeader><CardTitle>{t("Style")}</CardTitle></CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    <Label htmlFor="workspace-settings-style">{t("Style description")}</Label>
                    <Textarea id="workspace-settings-style" value={settings.style_description} onChange={(event) => setField("style_description", event.target.value)} maxLength={1400} readOnly={!canEdit || save.isPending} rows={4} />
                  </div>
                </CardContent>
              </Card>
            )}
            {canEdit && (
              <div className="flex justify-end">
                <Button type="submit" disabled={!draft || save.isPending} data-testid="button-save-workspace-settings">
                  {save.isPending ? t("Saving…") : t("Save workspace settings")}
                </Button>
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
