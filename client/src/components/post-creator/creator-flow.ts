import type { TextRenderMode } from "@shared/schema";
import type { CreatorDraft } from "./use-creator-draft";

/** Toggles which content types appear in the Content Type step. Flip a
 *  boolean to enable/disable a type without touching the rest of the dialog.
 *  When exactly one type is enabled, the Content Type step is hidden and
 *  contentType is pre-set to that single value (D-02). */
export const CONTENT_TYPE_ENABLED = {
  image: true,
  video: false,
  carousel: true,
  enhancement: true,
} as const;

export type ContentType = keyof typeof CONTENT_TYPE_ENABLED;

/** Derived: list of enabled content types in fixed display order. */
export const ENABLED_CONTENT_TYPES = (Object.keys(CONTENT_TYPE_ENABLED) as ContentType[])
  .filter((key) => CONTENT_TYPE_ENABLED[key]);

const IMAGE_STEPS = [
  ...(ENABLED_CONTENT_TYPES.length >= 2 ? ["Content Type"] : []),
  "Reference",
  "Post Mood",
  "Text on Image",
  "Logo Placement",
  "Format / Size",
];

const VIDEO_STEPS = [
  "Content Type",
  "Reference",
  "Post Mood",
  "Logo Placement",
  "Format / Size",
];

const CAROUSEL_STEPS = [
  ...(ENABLED_CONTENT_TYPES.length >= 2 ? ["Content Type"] : []),
  "Slides",
  "Reference",
  "Post Mood",
  "Format / Size",
];

const ENHANCEMENT_STEPS = [
  ...(ENABLED_CONTENT_TYPES.length >= 2 ? ["Content Type"] : []),
  "Upload Photo",
  "Scenery Picker",
];

/**
 * F1 (D-02) — column count scales inversely with slide count to keep
 * thumbnails as large as possible inside the dialog body.
 * 3 → cols-3 (large), 4 → cols-4, 5-6 → cols-3 (2-row split), 7-8 → cols-4 (2-row split).
 */
export function gridColsForCount(count: number): string {
  if (count <= 3) return "grid-cols-3";
  if (count === 4) return "grid-cols-4";
  if (count <= 6) return "grid-cols-3";
  return "grid-cols-4";
}

const EXACT_TEXT_PATTERN = /(?:[$€£¥]|\br\$\b|\busd\b|\beur\b|\bgbp\b|\d+[.,]\d{2}|\d+%|\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b|\b\d{2}:\d{2}\b)/i;

export function detectTextRenderMode(text: string): TextRenderMode {
  const normalized = text.trim();
  if (!normalized) return "auto";
  return EXACT_TEXT_PATTERN.test(normalized) ? "exact" : "guided";
}

export function creatorSteps(contentType: ContentType) {
  if (contentType === "video") return VIDEO_STEPS;
  if (contentType === "carousel") return CAROUSEL_STEPS;
  if (contentType === "enhancement") return ENHANCEMENT_STEPS;
  return IMAGE_STEPS;
}

export function creatorDraftAttachments(
  contentType: ContentType, missingFiles: string[], referenceFileNames: string[], enhancementFileName?: string,
) {
  if (contentType === "enhancement") return enhancementFileName === undefined ? missingFiles : [enhancementFileName];
  return [...missingFiles, ...referenceFileNames];
}

export function creatorResumeState(draft: Pick<CreatorDraft, "contentType" | "step" | "attachments" | "useBrandReferences">) {
  const missingFiles = draft.attachments ?? [];
  let step = Math.min(draft.step, creatorSteps(draft.contentType).length - 1);
  // Enhancement always needs its photo again. Other flows with missing files revisit Reference.
  if (draft.contentType === "enhancement") step = 1;
  else if (missingFiles.length > 0) step = draft.contentType === "carousel" ? 2 : 1;
  return { missingFiles, step, useBrandReferences: draft.useBrandReferences ?? true };
}
