import type { WorkspacePost, WorkspacePostFormat } from "@shared/workspace-posts";

type DraftMedia = { imageUrls: string[]; videoUrl: string };
type DraftFields = DraftMedia & { caption: string; format: WorkspacePostFormat };

export type DraftEditor = DraftFields & {
  id: string;
  instanceId: string;
  isNew: boolean;
  initial: DraftFields;
  revision?: number;
  otherMedia: Partial<Record<WorkspacePostFormat, DraftMedia>>;
  error: string;
  conflict?: { current: WorkspacePost; copyId: string };
};

export function createDraftEditor(id: string, instanceId: string, post?: WorkspacePost): DraftEditor {
  const initial = {
    caption: post?.caption ?? "",
    format: post?.format ?? "feed",
    imageUrls: post?.image_urls ?? (post?.image_url ? [post.image_url] : []),
    videoUrl: post?.video_url ?? "",
  };
  return { id, instanceId, isNew: !post, initial, revision: post?.revision, otherMedia: {}, ...initial, error: "" };
}

export function changeDraftFormat(editor: DraftEditor, format: WorkspacePostFormat): DraftEditor {
  if (format === editor.format) return editor;
  const otherMedia = { ...editor.otherMedia };
  const savedMedia = otherMedia[format];
  delete otherMedia[format];
  otherMedia[editor.format] = { imageUrls: editor.imageUrls, videoUrl: editor.videoUrl };

  const videoUrl = format === "feed" ? "" : editor.videoUrl;
  const imageUrls = format === "feed" ? editor.imageUrls : format === "story" && videoUrl ? [] : editor.imageUrls.slice(0, 1);
  return { ...editor, format, ...(savedMedia ?? { imageUrls, videoUrl }), otherMedia, error: "" };
}

export function draftBody(input: DraftEditor) {
  const imageUrls = input.imageUrls.map(url => url.trim());
  return {
    caption: input.caption,
    image_url: imageUrls[0] || null,
    image_urls: imageUrls.length > 1 ? imageUrls : null,
    format: input.format,
    video_url: input.videoUrl.trim() || null,
  };
}

export function hasOtherDraftMedia({ otherMedia, imageUrls, videoUrl }: DraftEditor) {
  const active = new Set(imageUrls.map(url => url.trim()));
  const discardsMedia = (media: DraftMedia) => (media.videoUrl.trim() && media.videoUrl.trim() !== videoUrl.trim()) ||
    media.imageUrls.some(url => url.trim() && !active.has(url.trim()));
  return Object.values(otherMedia).some(discardsMedia);
}

export function hasDraftChanges(editor: DraftEditor) {
  const { initial, caption, format, imageUrls, videoUrl } = editor;
  return caption !== initial.caption || format !== initial.format || videoUrl !== initial.videoUrl ||
    imageUrls.length !== initial.imageUrls.length || imageUrls.some((url, index) => url !== initial.imageUrls[index]) ||
    hasOtherDraftMedia(editor);
}
