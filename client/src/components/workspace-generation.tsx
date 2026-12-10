import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useTranslation } from "@/hooks/useTranslation";
import { queryClient } from "@/lib/queryClient";
import { workspaceRequest } from "@/lib/workspace";
import {
  workspaceGenerationPolicySchema, workspaceGenerationRequestSchema, workspaceGenerationSettingsSchema,
  type WorkspaceGenerationPolicy, type WorkspaceGenerationRequest, type WorkspaceGenerationSettings,
} from "@shared/workspace-generation";
import { workspacePostSchema } from "@shared/workspace-posts";

export const workspaceGenerationUrl = (id: string) => `/api/workspaces/${id}/generation`;
export const generationLabels = { platform: "Platform API", own_key: "Workspace API key" };

export function useWorkspaceGeneration(id: string, token: string, userId: string) {
  return useQuery({
    queryKey: [workspaceGenerationUrl(id), userId],
    queryFn: async ({ signal }) => workspaceGenerationSettingsSchema.parse(
      await workspaceRequest(token, "GET", workspaceGenerationUrl(id), { signal }),
    ),
    enabled: Boolean(token && id),
  });
}

export function WorkspaceGenerationSettingsPanel({ workspaceId, token, settings, canEdit }: {
  workspaceId: string; token: string; settings: WorkspaceGenerationSettings; canEdit: boolean;
}) {
  const { t } = useTranslation();
  const [key, setKey] = useState("");
  const url = workspaceGenerationUrl(workspaceId);
  const save = useMutation({
    mutationFn: (api_key: string | null) => workspaceRequest(token, "PUT", url + "/key", { body: { api_key } }),
    onSuccess: () => {
      setKey("");
      void queryClient.invalidateQueries({ queryKey: [url] });
    },
  });
  return (
    <Card>
      <CardHeader><CardTitle>{t("Generation sources")}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {settings.sources.includes("platform") && <p>{t("Platform API")}</p>}
        {settings.own_key_enabled && canEdit && (
          <form className="space-y-3" onSubmit={event => { event.preventDefault(); save.mutate(key.trim()); }}>
            <Label htmlFor="workspace-generation-key">{t("OpenRouter API key")}</Label>
            <Input id="workspace-generation-key" type="password" value={key} maxLength={512} autoComplete="new-password"
              disabled={save.isPending} onChange={event => setKey(event.target.value)} />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={!key.trim() || save.isPending}>{t("Save API key")}</Button>
              {settings.has_own_key && <Button type="button" variant="outline" disabled={save.isPending}
                onClick={() => save.mutate(null)}>{t("Remove API key")}</Button>}
            </div>
            {settings.has_own_key && <p role="status" className="text-sm text-muted-foreground">{t("Workspace API key connected.")}</p>}
            {save.isError && <p role="alert" className="text-sm text-destructive">{t(save.error.message)}</p>}
          </form>
        )}
        {settings.has_own_key && !canEdit && <p>{t("Workspace API key connected.")}</p>}
      </CardContent>
    </Card>
  );
}

export function WorkspaceGenerationPolicyPanel({ workspaceId, token, userId }: { workspaceId: string; token: string; userId: string }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<WorkspaceGenerationPolicy>();
  const url = `/api/admin/workspaces/${workspaceId}/generation`;
  const queryKey = [url, userId];
  const load = useQuery({
    queryKey,
    queryFn: async ({ signal }) => workspaceGenerationPolicySchema.parse(await workspaceRequest(token, "GET", url, { signal })),
  });
  const save = useMutation({
    mutationFn: async (body: WorkspaceGenerationPolicy) =>
      workspaceGenerationPolicySchema.parse(await workspaceRequest(token, "PUT", url, { body })),
    onSuccess: value => {
      queryClient.setQueryData(queryKey, value);
      void queryClient.invalidateQueries({ queryKey: [workspaceGenerationUrl(workspaceId)] });
      setDraft(undefined);
    },
  });
  const policy = draft ?? load.data;
  return (
    <Card>
      <CardHeader><CardTitle>{t("Workspace generation access")}</CardTitle></CardHeader>
      <CardContent>
        {load.isPending && <p role="status">{t("Loading…")}</p>}
        {load.isError && <p role="alert">{t(load.error.message)}</p>}
        {policy && (
          <form className="space-y-4" onSubmit={event => { event.preventDefault(); if (draft) save.mutate(draft); }}>
            <div className="space-y-2">
              <Label htmlFor="workspace-platform-limit">{t("Platform API requests per month")}</Label>
              <Input id="workspace-platform-limit" type="number" min={0} max={10000} value={policy.platform_monthly_limit}
                disabled={save.isPending}
                onChange={event => setDraft({ ...policy, platform_monthly_limit: Number(event.target.value) })} />
              <p className="text-sm text-muted-foreground">{t("Set to zero to turn off the platform API for this workspace.")}</p>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox id="workspace-own-key-enabled" checked={policy.own_key_enabled} disabled={save.isPending}
                onCheckedChange={value => setDraft({ ...policy, own_key_enabled: value === true })} />
              <Label htmlFor="workspace-own-key-enabled">{t("Allow a workspace API key")}</Label>
            </div>
            {save.isError && <p role="alert" className="text-sm text-destructive">{t(save.error.message)}</p>}
            {save.isSuccess && !draft && <p role="status" className="text-sm text-muted-foreground">{t("Workspace settings saved.")}</p>}
            <Button type="submit" disabled={save.isPending || !draft}>{t("Save changes")}</Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

export function WorkspaceGenerateDialog({ workspaceId, workspaceName, token, sources, hasLogo, onClose, onGenerated }: {
  workspaceId: string; workspaceName: string; token: string; sources: WorkspaceGenerationSettings["sources"]; hasLogo: boolean;
  onClose: () => void; onGenerated: () => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<WorkspaceGenerationRequest>(() => ({
    request_id: crypto.randomUUID(), prompt: "", source: sources[0], aspect_ratio: "1:1", use_logo: hasLogo,
  }));
  const save = useMutation({
    mutationFn: async (input: WorkspaceGenerationRequest) => workspacePostSchema.parse(await workspaceRequest(
      token, "POST", workspaceGenerationUrl(workspaceId) + "/posts", { body: input },
    )),
    onSuccess: onGenerated,
  });
  function update(fields: Partial<WorkspaceGenerationRequest>) {
    setDraft(current => ({ ...current, ...fields, request_id: crypto.randomUUID() }));
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const valid = workspaceGenerationRequestSchema.safeParse(draft);
    if (valid.success && sources.includes(valid.data.source) && !save.isPending) save.mutate(valid.data);
  }
  return (
    <Dialog open onOpenChange={open => { if (!open && !save.isPending) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Generate post")}</DialogTitle>
          <DialogDescription>{workspaceName}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={submit}>
          <div className="space-y-2">
            <Label htmlFor="workspace-generation-prompt">{t("What should this post say?")}</Label>
            <Textarea id="workspace-generation-prompt" required minLength={2} maxLength={6000} value={draft.prompt}
              disabled={save.isPending} onChange={event => update({ prompt: event.target.value })} />
          </div>
          {sources.length > 1 && (
            <div className="space-y-2">
              <Label htmlFor="workspace-generation-source">{t("Generation source")}</Label>
              <select id="workspace-generation-source" className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                value={draft.source} disabled={save.isPending}
                onChange={event => update({ source: event.target.value as WorkspaceGenerationRequest["source"] })}>
                {sources.map(source => <option key={source} value={source}>{t(generationLabels[source])}</option>)}
              </select>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="workspace-generation-ratio">{t("Aspect ratio")}</Label>
            <select id="workspace-generation-ratio" className="h-10 w-full rounded-md border bg-background px-3 text-sm"
              value={draft.aspect_ratio} disabled={save.isPending}
              onChange={event => update({ aspect_ratio: event.target.value as WorkspaceGenerationRequest["aspect_ratio"] })}>
              {workspaceGenerationRequestSchema.shape.aspect_ratio.options.map(ratio => <option key={ratio}>{ratio}</option>)}
            </select>
          </div>
          {hasLogo && (
            <div className="flex items-center gap-2">
              <Checkbox id="workspace-generation-logo" checked={draft.use_logo} disabled={save.isPending}
                onCheckedChange={value => update({ use_logo: value === true })} />
              <Label htmlFor="workspace-generation-logo">{t("Include logo")}</Label>
            </div>
          )}
          {save.isPending && <p role="status" className="text-sm text-muted-foreground">{t("Generating image and caption…")}</p>}
          {save.isError && <p role="alert" className="text-sm text-destructive">{t(save.error.message)}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>{t("Cancel")}</Button>
            <Button type="submit" disabled={draft.prompt.trim().length < 2 || save.isPending}>{t("Generate post")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
