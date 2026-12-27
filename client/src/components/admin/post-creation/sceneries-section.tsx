import { useEffect, useState } from "react";
import { Image as ImageIcon, Pencil, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormField } from "@/components/ui/form-field";
import { IconAction } from "@/components/ui/icon-action";
import { MediaDropzone } from "@/components/ui/media-dropzone";
import { MediaThumb } from "@/components/ui/media-thumb";
import { SaveButton } from "@/components/ui/save-button";
import { SettingsSection } from "@/components/ui/settings-panel";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { useCatalogList, type SetCatalog } from "@/hooks/admin/use-catalog-list";
import { useTranslation } from "@/hooks/useTranslation";
import { uploadViaPresign } from "@/lib/upload";
import type { Scenery, StyleCatalog } from "@shared/schema";
import { TextSetting } from "../text-setting";

const MAX_PREVIEW_BYTES = 5 * 1024 * 1024;

function SceneryDialog({ scenery, onClose, onSave, newId }: {
  /** The scenery being edited, or `"new"`. */
  scenery: Scenery | "new";
  onClose: () => void;
  onSave: (scenery: Scenery) => void;
  newId: (name: string) => string | null;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const saved = scenery === "new" ? null : scenery;
  const [label, setLabel] = useState(saved?.label ?? "");
  const [prompt, setPrompt] = useState(saved?.prompt_snippet ?? "");
  const [previewUrl, setPreviewUrl] = useState(saved?.preview_image_url ?? null);
  const [file, setFile] = useState<File | null>(null);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!file) return setFileUrl(null);
    const url = URL.createObjectURL(file);
    setFileUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function choose(next: File) {
    if (next.size > MAX_PREVIEW_BYTES) {
      toast({ title: t("File too large"), description: t("Images must be under 5MB"), variant: "destructive" });
      return;
    }
    setFile(next);
  }

  async function save() {
    const id = saved?.id ?? newId(label);
    if (!id) return;
    setSaving(true);
    try {
      const uploaded = file ? await uploadViaPresign({ kind: "scenery-preview", file, sceneryId: id }) : previewUrl;
      onSave({ id, label: label.trim(), prompt_snippet: prompt.trim(), preview_image_url: uploaded, is_active: saved?.is_active ?? true });
    } catch (error) {
      toast({ title: t("Upload failed"), description: error instanceof Error ? error.message : undefined, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}>
      <DialogContent>
        <form className="space-y-field" onSubmit={event => { event.preventDefault(); void save(); }}>
          <DialogHeader>
            <DialogTitle>{t(saved ? "Edit Scenery" : "Add Scenery")}</DialogTitle>
            <DialogDescription>{t("Configure scenery preset for product photo enhancement.")}</DialogDescription>
          </DialogHeader>
          <FormField label={t("Preview Image")}>
            <MediaDropzone className="aspect-video h-auto" label={t("Upload image")} hint={t("PNG, JPG, WEBP up to 5 MB")} accept="image/png,image/jpeg,image/webp"
              previewUrl={fileUrl ?? previewUrl} disabled={saving} onFiles={([next]) => choose(next)}
              onRemove={() => { setFile(null); setPreviewUrl(null); }} testId="upload-scenery-preview" />
          </FormField>
          <TextSetting id="scenery-label" label={t("Label")} value={label} onChange={setLabel} placeholder={t("e.g. Marble Light")} />
          <TextSetting id="scenery-prompt-snippet" label={t("Prompt Snippet")} rows={4} value={prompt} onChange={setPrompt}
            placeholder={t("e.g. Clean light marble surface with soft natural window light...")} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>{t("Cancel")}</Button>
            <SaveButton pending={saving} disabled={!label.trim() || !prompt.trim()}>{t(saved ? "Save" : "Create Scenery")}</SaveButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function SceneriesSection({ catalog, setCatalog }: { catalog: StyleCatalog; setCatalog: SetCatalog }) {
  const { t } = useTranslation();
  const sceneries = useCatalogList("sceneries", catalog, setCatalog);
  const [editing, setEditing] = useState<Scenery | "new" | null>(null);
  const [removing, setRemoving] = useState<Scenery | null>(null);

  function save(next: Scenery) {
    sceneries.change(list => list.some(item => item.id === next.id) ? list.map(item => item.id === next.id ? next : item) : [...list, next]);
    setEditing(null);
  }

  return (
    <SettingsSection title={t("Sceneries")} description={t("Manage scenery presets available in product photo enhancement.")}
      badge={<Button type="button" variant="outline" size="sm" onClick={() => setEditing("new")} data-testid="add-scenery-button">
        <Plus aria-hidden="true" />{t("Add Scenery")}
      </Button>}>
      {sceneries.items.length === 0 ? <EmptyState compact icon={ImageIcon} title={t("No sceneries configured. Add one to get started.")} /> : (
        <ul className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
          {sceneries.items.map(scenery => (
            <li key={scenery.id} className="flex min-w-0 flex-col overflow-hidden rounded-xl border" data-testid={`scenery-card-${scenery.id}`}>
              <MediaThumb images={[scenery.preview_image_url]} className="aspect-video h-auto w-full rounded-none" />
              <div className="flex-1 space-y-1 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="truncate text-sm font-semibold" title={scenery.label}>{scenery.label}</h3>
                  {!scenery.is_active && <Badge variant="secondary">{t("Inactive")}</Badge>}
                </div>
                <p className="line-clamp-2 break-words text-sm text-muted-foreground" title={scenery.prompt_snippet}>{scenery.prompt_snippet}</p>
              </div>
              <div className="flex items-center justify-between gap-2 border-t px-4 py-2">
                <Switch aria-label={`${t("Active")}: ${scenery.label}`} checked={scenery.is_active}
                  onCheckedChange={is_active => sceneries.update(scenery.id, { is_active })} data-testid={`toggle-active-scenery-${scenery.id}`} />
                <div className="flex">
                  <IconAction icon={Pencil} label={t("Edit")} onClick={() => setEditing(scenery)} data-testid={`edit-scenery-${scenery.id}`} />
                  <IconAction icon={Trash2} label={t("Delete")} onClick={() => setRemoving(scenery)} data-testid={`delete-scenery-${scenery.id}`} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && <SceneryDialog scenery={editing} onClose={() => setEditing(null)} onSave={save} newId={sceneries.newId} />}
      <ConfirmDialog open={Boolean(removing)} destructive onClose={() => setRemoving(null)} title={t("Delete Scenery")} confirmLabel={t("Delete")}
        description={<>{t("This will remove")} <strong>{removing?.label}</strong> {t("from the catalog. Save the post settings to persist this change.")}</>}
        testId={`confirm-delete-scenery-${removing?.id}`} onConfirm={() => { sceneries.remove(removing!.id); setRemoving(null); }} />
    </SettingsSection>
  );
}
