import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { CollapsibleItem, CollapsibleList } from "@/components/ui/collapsible-list";
import { IconAction } from "@/components/ui/icon-action";
import { MediaDropzone } from "@/components/ui/media-dropzone";
import { MediaThumb } from "@/components/ui/media-thumb";
import { SettingsSection } from "@/components/ui/settings-panel";
import { LoadingState } from "@/components/ui/spinner";
import { useToast } from "@/hooks/use-toast";
import { useAdminMutation } from "@/hooks/admin/use-admin-mutation";
import { useTranslation } from "@/hooks/useTranslation";
import { IMAGE_ACCEPT, uploadViaPresign } from "@/lib/upload";
import {
  MAX_STYLE_REFERENCE_PHOTOS, type StyleCatalog, type StyleReferencePhotosResponse, type StyleReferenceScope,
} from "@shared/schema";

const endpoint = "/api/admin/style-reference-photos";
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/** These pictures live in their own table, so each one is saved as soon as it is added or removed. */
export function ReferenceBoardsSection({ catalog }: { catalog: StyleCatalog }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [uploading, setUploading] = useState<string | null>(null);
  const { data, isLoading } = useQuery<StyleReferencePhotosResponse>({ queryKey: [endpoint] });
  const add = useAdminMutation<{ scope: StyleReferenceScope; style_id: string; photo_url: string }>({
    request: body => ["POST", endpoint, body],
    refresh: [[endpoint]],
    success: "Reference image added",
    failure: "Failed to add reference image",
  });
  const remove = useAdminMutation<string>({
    request: id => ["DELETE", `${endpoint}/${id}`],
    refresh: [[endpoint]],
    success: "Reference image removed",
    failure: "Failed to remove reference image",
  });

  async function upload(scope: StyleReferenceScope, styleId: string, file: File) {
    if (file.size > MAX_UPLOAD_BYTES) {
      toast({ title: t("Image must be under 5 MB"), variant: "destructive" });
      return;
    }
    setUploading(`${scope}-${styleId}`);
    try {
      add.mutate({ scope, style_id: styleId, photo_url: await uploadViaPresign({ kind: "style-board", file, scope, styleId }) });
    } catch (error) {
      toast({ title: t("Failed to add reference image"), description: error instanceof Error ? error.message : undefined, variant: "destructive" });
    } finally {
      setUploading(null);
    }
  }

  const board = (scope: StyleReferenceScope, { id, label }: { id: string; label: string }) => {
    const key = `${scope}-${id}`;
    const photos = (data?.photos ?? []).filter(photo => photo.scope === scope && photo.style_id === id).sort((a, b) => a.position - b.position);
    return (
      <CollapsibleItem key={key} value={key} title={label} detail={`${photos.length}/${MAX_STYLE_REFERENCE_PHOTOS} ${t("images")}`}>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {photos.map(photo => (
            <li key={photo.id} className="group relative">
              <MediaThumb images={[photo.photo_url]} className="aspect-square h-auto w-full rounded-xl" />
              <IconAction icon={X} label={t("Remove reference image")} variant="overlay" onHover className="absolute right-2 top-2 text-white hover:text-white"
                disabled={remove.isPending} onClick={() => remove.mutate(photo.id)} data-testid={`remove-style-reference-photo-${photo.id}`} />
            </li>
          ))}
          {photos.length < MAX_STYLE_REFERENCE_PHOTOS && (
            <li>
              <MediaDropzone className="aspect-square h-auto" icon={Plus} label={t("Add image")} accept={IMAGE_ACCEPT} pending={uploading === key}
                onFiles={([file]) => void upload(scope, id, file)} testId={`add-style-reference-photo-${key}`} />
            </li>
          )}
        </ul>
      </CollapsibleItem>
    );
  };

  return (
    <SettingsSection title={t("Style Reference Boards")}
      description={t("Platform-curated reference images attached to generation when a style or mood is selected.")}>
      {isLoading ? <LoadingState /> : ([["style", "Brand Styles", catalog.styles], ["post_mood", "Post Moods", catalog.post_moods]] as const).map(([scope, title, items]) => (
        <div key={scope} className="space-y-label">
          <h3 className="text-sm font-semibold">{t(title)}</h3>
          <CollapsibleList>{items.map(item => board(scope, item))}</CollapsibleList>
        </div>
      ))}
    </SettingsSection>
  );
}
