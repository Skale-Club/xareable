// F5: draft persistence (09.1 D-15..D-22)
import { z } from "zod";
import { LOGO_POSITIONS, SUPPORTED_LANGUAGES } from "@shared/schema";

export const DRAFT_STORAGE_KEY = "xareable.postCreator.draft";
export const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // D-19: 7 days
export const DRAFT_DEBOUNCE_MS = 500; // D-20

const draftSchema = z.object({
  savedAt: z.string().datetime(),
  contentType: z.enum(["image", "video", "carousel", "enhancement"]),
  step: z.number().int().min(0).max(5),
  referenceText: z.string(),
  slideCount: z.number().int().min(3).max(8),
  postMood: z.string(),
  aspectRatio: z.string().min(1),
  imageResolution: z.enum(["512px", "1K", "2K", "4K"]),
  videoDuration: z.enum(["4", "6", "8"]),
  videoResolution: z.enum(["720p", "1080p", "4k"]),
  useText: z.boolean(),
  copyText: z.string(),
  selectedTextStyleIds: z.array(z.string()).max(3),
  useLogo: z.boolean(),
  logoPosition: z.enum(LOGO_POSITIONS),
  contentLanguage: z.enum(SUPPORTED_LANGUAGES),
  sceneryId: z.string().nullable(),
  attachments: z.array(z.string()).optional(),
  useBrandReferences: z.boolean().optional(),
});
export type CreatorDraft = z.infer<typeof draftSchema>;

export function loadDraft(owner: string): CreatorDraft | null {
  if (!owner) return null;
  const key = `${DRAFT_STORAGE_KEY}:${owner}`;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = draftSchema.parse(JSON.parse(raw));
    const ageMs = Date.now() - new Date(parsed.savedAt).getTime();
    if (Number.isNaN(ageMs) || ageMs > DRAFT_TTL_MS) {
      // D-19: silent expiry
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    // Corrupt JSON — wipe and start fresh
    try { localStorage.removeItem(key); } catch {}
    return null;
  }
}

export function clearDraft(owner: string): void {
  try { localStorage.removeItem(`${DRAFT_STORAGE_KEY}:${owner}`); } catch {}
}

export function saveDraft(owner: string, draft: Omit<CreatorDraft, "savedAt">): boolean {
  if (!owner) return false;
  try {
    const payload: CreatorDraft = { ...draft, savedAt: new Date().toISOString() };
    localStorage.setItem(`${DRAFT_STORAGE_KEY}:${owner}`, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}
