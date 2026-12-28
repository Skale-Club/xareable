import type { EditorialDraft } from "@shared/simulagol-editorial";

export type LocalEdit = { original: EditorialDraft; caption: string; image?: File };

export function editorialForbidden(error: Error | null) {
  // apiRequest currently prefixes HTTP errors with the status code.
  return Boolean(error && (("status" in error && error.status === 403) || /^403:/.test(error.message)));
}

/** Keep the version the editor actually saw until they review a concurrent change. */
export function editorialConflict(edit: LocalEdit | undefined, current?: EditorialDraft) {
  if (!edit) return false;
  const { original } = edit;
  return !current || current.state !== "review" || original.updated_at !== current.updated_at ||
    original.revision !== current.revision || original.caption !== current.caption ||
    original.artwork_url !== current.artwork_url || original.custom_artwork_url !== current.custom_artwork_url;
}

export function editDraft(original: EditorialDraft, caption: string, image?: File): LocalEdit | undefined {
  if (caption !== original.caption || image) return { original, caption, image };
}

/** Keeping a replacement image must not roll back another editor's caption. */
export function keepEdits(edit: LocalEdit, current: EditorialDraft) {
  return editDraft(current, edit.caption === edit.original.caption ? current.caption : edit.caption, edit.image);
}
