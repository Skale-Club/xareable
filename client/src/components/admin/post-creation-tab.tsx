import { useQuery } from "@tanstack/react-query";
import { PageLoader } from "@/components/page-loader";
import { PageHeader } from "@/components/ui/page";
import { SaveBar } from "@/components/ui/save-bar";
import { SettingsPanel } from "@/components/ui/settings-panel";
import { useAdminMutation } from "@/hooks/admin/use-admin-mutation";
import type { SetCatalog } from "@/hooks/admin/use-catalog-list";
import { useTranslation } from "@/hooks/useTranslation";
import { adminFetch } from "@/lib/admin";
import type { StyleCatalog } from "@shared/schema";
import { useState } from "react";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { LoadError } from "./load-error";
import {
  AIModelsSection, BrandStylesSection, FormatsSection, PostMoodsSection, ReferenceBoardsSection, SceneriesSection, TextStylesSection,
} from "./post-creation";

const endpoint = "/api/admin/style-catalog";

export function PostCreationTab() {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<StyleCatalog | null>(null);
  const { data, isLoading, error } = useQuery<StyleCatalog>({ queryKey: [endpoint], queryFn: () => adminFetch(endpoint) });
  useUnsavedChanges(draft !== null && JSON.stringify(draft) !== JSON.stringify(data));
  const save = useAdminMutation<StyleCatalog>({
    request: catalog => ["PATCH", endpoint, catalog],
    refresh: [[endpoint], ["/api/style-catalog"]],
    success: "Post settings updated successfully",
    failure: "Failed to update post settings",
    onSuccess: () => setDraft(null),
  });

  if (isLoading) return <PageLoader />;
  if (!data) return <LoadError title={t("Post settings failed to load")} error={error} />;

  const catalog = draft ?? data;
  const setCatalog: SetCatalog = update => setDraft(current => typeof update === "function" ? update(current ?? data) : update);
  const form = { catalog, setCatalog };

  return (
    <>
      <PageHeader title={t("Post Creation")} />
      <SettingsPanel>
        <AIModelsSection {...form} />
        <BrandStylesSection {...form} />
        <PostMoodsSection {...form} />
        <TextStylesSection {...form} />
        <FormatsSection {...form} kind="post_formats" />
        <FormatsSection {...form} kind="video_formats" />
        <SceneriesSection {...form} />
        <ReferenceBoardsSection catalog={catalog} />
      </SettingsPanel>
      <SaveBar dirty={draft !== null && JSON.stringify(draft) !== JSON.stringify(data)} pending={save.isPending}
        onDiscard={() => setDraft(null)} onSave={() => save.mutate(catalog)} />
    </>
  );
}
