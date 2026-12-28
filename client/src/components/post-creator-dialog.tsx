import { cn } from "@/lib/utils";
import { Switch } from "@/components/ui/switch";
import { IconTile } from "@/components/ui/icon-tile";
import { MediaDropzone } from "@/components/ui/media-dropzone";
import { Choice } from "@/components/ui/choice";
import { FormField } from "@/components/ui/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { GenerationFailure } from "@/lib/generation-response";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { fetchSSE } from "@/lib/sse-fetch";
import { useAuth } from "@/lib/auth";
import { usePostCreator } from "@/lib/post-creator";
import { usePostViewer } from "@/lib/post-viewer";
import { AddCreditsModal } from "@/components/add-credits-modal";
import { UpgradePlanModal } from "@/components/upgrade-plan-modal";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { GeneratingLoader } from "@/components/ui/generating-loader";
import { ContentLanguageSelect } from "@/components/ui/ContentLanguageSelect";
import { TypographySelector } from "@/components/ui/typography-selector";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import {
  Sparkles, ChevronLeft, ChevronRight, Megaphone, Plus, Info, Droplets, Flame, ImagePlus, X, ImageIcon, VideoIcon, LayoutPanelTop, AlertTriangle,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import {
  DEFAULT_STYLE_CATALOG, MAX_FEATURED_POST_MOODS_PER_STYLE, type BrandReferencePhotosResponse, type CreditStatus, type StyleCatalog, type TextRenderMode,
} from "@shared/schema";
import {
  DRAFT_DEBOUNCE_MS,
  type CreatorDraft,
  loadDraft,
  clearDraft,
  saveDraft,
} from "@/components/post-creator/use-creator-draft";
import { FormatPicker, IconChoice, LogoPicker, StepHeader, StepIntro, TextChoice, VoiceTextField } from "@/components/post-form-parts";
import { useReferenceImages, type ReferenceImage } from "@/components/post-creator/use-reference-images";
import { useEnhancementUpload, type EnhancementFile } from "@/components/post-creator/use-enhancement-upload";

const POST_MOOD_ICONS: Record<string, React.ElementType> = {
  promo: Megaphone,
  info: Info,
  clean: Droplets,
  vibrant: Flame,
};

/** Toggles which content types appear in the Content Type step. Flip a
 *  boolean to enable/disable a type without touching the rest of the dialog.
 *  When exactly one type is enabled, the Content Type step is hidden and
 *  contentType is pre-set to that single value (D-02). */
const CONTENT_TYPE_ENABLED = {
  image: true,
  video: false,
  carousel: true,
  enhancement: true,
} as const;

type ContentType = keyof typeof CONTENT_TYPE_ENABLED;

/** Derived: list of enabled content types in fixed display order. */
const ENABLED_CONTENT_TYPES = (Object.keys(CONTENT_TYPE_ENABLED) as ContentType[])
  .filter((key) => CONTENT_TYPE_ENABLED[key]);

/** Set to true to re-enable image resolution picker (512px/1K/2K/4K) */
const RESOLUTION_PICKER_ENABLED = false;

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
function gridColsForCount(count: number): string {
  if (count <= 3) return "grid-cols-3";
  if (count === 4) return "grid-cols-4";
  if (count <= 6) return "grid-cols-3";
  return "grid-cols-4";
}

type ViewMode = "form" | "generating" | "result";

const EXACT_TEXT_PATTERN = /(?:[$€£¥]|\br\$\b|\busd\b|\beur\b|\bgbp\b|\d+[.,]\d{2}|\d+%|\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b|\b\d{2}:\d{2}\b)/i;

function detectTextRenderMode(text: string): TextRenderMode {
  const normalized = text.trim();
  if (!normalized) return "auto";
  return EXACT_TEXT_PATTERN.test(normalized) ? "exact" : "guided";
}

export function PostCreatorDialog() {
  const { brand, profile, user } = useAuth();
  const owner = user?.id ?? "";
  const { isOpen, closeCreator, markCreated, contentLanguage, setContentLanguage } = usePostCreator();
  const { openViewer } = usePostViewer();
  const { toast } = useToast();
  const { t } = useTranslation();
  const usesOwnApiKey = profile?.is_admin === true || profile?.is_affiliate === true;

  const [viewMode, setViewMode] = useState<ViewMode>("form");
  const [contentType, setContentType] = useState<ContentType>(
    ENABLED_CONTENT_TYPES[0] ?? "image",
  );
  const [step, setStep] = useState(0);
  const [slideCount, setSlideCount] = useState<number>(3);
  const [referenceText, setReferenceText] = useState("");
  const [referenceImages, setReferenceImages] = useState<ReferenceImage[]>([]);
  const [postMood, setPostMood] = useState(DEFAULT_STYLE_CATALOG.post_moods[0]?.id || "promo");
  const [copyText, setCopyText] = useState("");
  const [useText, setUseText] = useState(true);
  const [selectedTextStyleIds, setSelectedTextStyleIds] = useState<string[]>([]);
  const [isTextStylePickerOpen, setIsTextStylePickerOpen] = useState(false);
  const [useLogo, setUseLogo] = useState(false);
  const [logoPosition, setLogoPosition] = useState<CreatorDraft["logoPosition"]>("bottom-right");
  const [aspectRatio, setAspectRatio] = useState("1:1");
  const [imageResolution, setImageResolution] = useState<"512px" | "1K" | "2K" | "4K">("1K");
  const [videoDuration, setVideoDuration] = useState<"4" | "6" | "8">("8");
  const [videoResolution, setVideoResolution] = useState<"720p" | "1080p" | "4k">("720p");
  const [progress, setProgress] = useState(0);
  const [progressMessage, setProgressMessage] = useState("");
  const [isAddCreditsOpen, setIsAddCreditsOpen] = useState(false);
  const [isUpgradeOpen, setIsUpgradeOpen] = useState(false);
  const [isOthersOpen, setIsOthersOpen] = useState(false);
  // Carousel result state (Task 2)
  const [carouselSlides, setCarouselSlides] = useState<Array<{
    slideNumber: number;
    imageUrl: string | null;
    failed: boolean;
  }>>([]);
  const [carouselCaption, setCarouselCaption] = useState<string>("");
  const [carouselSavedCount, setCarouselSavedCount] = useState<number>(0);
  const [carouselRequestedCount, setCarouselRequestedCount] = useState<number>(0);
  const [carouselStatus, setCarouselStatus] = useState<"completed" | "draft" | null>(null);
  const [carouselCurrentSlide, setCarouselCurrentSlide] = useState<number>(0);
  // F2 — hover preview state (D-04..D-06). Holds the URL of the currently
  // hovered result-view slide image. null when no slide is hovered.
  const [hoveredSlideUrl, setHoveredSlideUrl] = useState<string | null>(null);
  // F5 — draft banner state. Set on dialog open if a fresh draft exists.
  // Cleared by user choosing Continue or Start fresh.
  const [pendingDraft, setPendingDraft] = useState<CreatorDraft | null>(() => loadDraft(owner));
  const [missingFiles, setMissingFiles] = useState<string[]>([]);
  const pendingSave = useRef<(() => void) | null>(null);
  const warned = useRef(false);
  const submitting = useRef(false);
  const prompted = useRef(false);
  function clearSavedDraft() {
    pendingSave.current = null;
    clearDraft(owner);
    setMissingFiles([]);
  }
  // Enhancement branch state (09-04)
  const [enhancementFile, setEnhancementFile] = useState<EnhancementFile | null>(null);
  const [sceneryId, setSceneryId] = useState<string | null>(null);
  const [useBrandReferences, setUseBrandReferences] = useState(true);
  const { data: creditStatus, isFetching: checkingCredits } = useQuery<CreditStatus>({
    queryKey: ["/api/credits/check?operation=generate"],
    enabled: isOpen && !usesOwnApiKey,
    staleTime: 0,
    refetchOnMount: "always",
  });
  const { data: styleCatalog } = useQuery<StyleCatalog>({
    queryKey: ["/api/style-catalog"],
    enabled: isOpen,
  });
  const { data: brandRefPhotos } = useQuery<BrandReferencePhotosResponse>({
    queryKey: ["/api/brand/reference-photos"],
    enabled: !!brand && contentType === "image",
  });
  const hasBrandReferences = (brandRefPhotos?.photos?.length ?? 0) > 0;
  const catalog = styleCatalog || DEFAULT_STYLE_CATALOG;
  /** Active scenery presets from the style catalog (D-13, D-14). Used to
   *  decide whether the Enhancement content type is offered (D-15) and to
   *  populate the Scenery Picker step in 09-04. */
  const activeSceneries = (catalog.sceneries ?? []).filter(
    (s) => s.is_active !== false,
  );
  const enhancementAvailable = activeSceneries.length > 0;
  const steps = (() => {
    if (contentType === "video") return VIDEO_STEPS;
    if (contentType === "carousel") return CAROUSEL_STEPS;
    if (contentType === "enhancement") return ENHANCEMENT_STEPS;
    return IMAGE_STEPS;
  })();
  const totalSteps = steps.length;
  const currentStepTitle = steps[step] || steps[0];
  const allPostMoods = catalog.post_moods;
  const styleFilteredPostMoods = catalog.post_moods.filter(
    (item) => !brand?.mood || item.style_ids.includes(brand.mood),
  );
  const featuredPostMoodsSource = styleFilteredPostMoods.length > 0
    ? styleFilteredPostMoods
    : allPostMoods;
  const featuredPostMoods = featuredPostMoodsSource.slice(0, MAX_FEATURED_POST_MOODS_PER_STYLE);
  const extraPostMoodIds = new Set(featuredPostMoods.map((item) => item.id));
  const extraPostMoods = allPostMoods.filter((item) => !extraPostMoodIds.has(item.id));
  const defaultPostMood = featuredPostMoods[0]?.id || allPostMoods[0]?.id || DEFAULT_STYLE_CATALOG.post_moods[0]?.id || "promo";
  const availableTextStyles = catalog.text_styles?.length ? catalog.text_styles : (DEFAULT_STYLE_CATALOG.text_styles || []);
  const isSelectedInFeaturedPostMoods = featuredPostMoods.some((item) => item.id === postMood);
  const isSelectedInExtraPostMoods = extraPostMoods.some((item) => item.id === postMood);
  const selectedPostMood = allPostMoods.find((item) => item.id === postMood);
  const normalizedCopyText = copyText.trim();
  const selectedTextMode = detectTextRenderMode(normalizedCopyText);
  const selectedTextStyles = availableTextStyles.filter((style) => selectedTextStyleIds.includes(style.id));

  useEffect(() => {
    const flush = () => pendingSave.current?.();
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
      flush();
    };
  }, []);

  useEffect(() => {
    if (!allPostMoods.some((item) => item.id === postMood)) {
      setPostMood(defaultPostMood);
    }
  }, [allPostMoods, defaultPostMood]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const validSelection = selectedTextStyleIds.filter((id) =>
      availableTextStyles.some((item) => item.id === id)
    );
    if (validSelection.length !== selectedTextStyleIds.length) {
      setSelectedTextStyleIds(validSelection);
    }
  }, [availableTextStyles, selectedTextStyleIds]);

  // Cleanup blob URL when enhancementFile changes (avoids memory leaks on Replace/clear).
  useEffect(() => {
    return () => {
      if (enhancementFile?.preview) URL.revokeObjectURL(enhancementFile.preview);
    };
  }, [enhancementFile]);

  function explainDenial(reason?: string | null) {
    if (reason === "usage_budget_reached") {
      toast({ title: t("Monthly spending limit reached. Review your budget in Billing."), variant: "destructive" });
    } else if (["upgrade_required", "subscription_required", "inactive_subscription"].includes(reason ?? "")) {
      setIsUpgradeOpen(true);
    } else {
      setIsAddCreditsOpen(true);
    }
  }

  useEffect(() => {
    if (checkingCredits || usesOwnApiKey || !creditStatus || prompted.current || viewMode !== "form") return;
    if (!creditStatus.allowed && creditStatus.free_generations_remaining === 0) {
      prompted.current = true;
      explainDenial(creditStatus.denial_reason);
    }
  }, [checkingCredits, creditStatus, usesOwnApiKey, viewMode]);

  function handleFailure(err: unknown) {
    setViewMode("form");
    const code = err instanceof GenerationFailure ? err.code : undefined;
    if (code && ["upgrade_required", "subscription_required", "inactive_subscription", "usage_budget_reached", "insufficient_credits"].includes(code)) {
      explainDenial(code);
      return;
    }
    toast({
      title: code === "pre_screen_rejected" ? t("Photo not accepted") : t("Generation failed"),
      description: code === "pre_screen_rejected" ? t("This photo cannot be enhanced. Please try a clear product photo.")
        : err instanceof Error ? t(err.message) : t("Something went wrong. Please try again."),
      variant: "destructive",
    });
  }

  function reportRecovery() {
    toast({ title: t("Saved. Check the caption and usage before trying again.") });
  }

  // F5 (D-20) — debounced save. Writes to localStorage 500ms after the last
  // state change while the dialog is open in form view. Persists D-16 fields
  // only. Skips during generating/result viewMode (no point saving a frozen
  // form). NEVER persists referenceImages or enhancementFile (D-17).
  useEffect(() => {
    if (!isOpen || pendingDraft || viewMode !== "form") return;
    const attachments = contentType === "enhancement" ? (enhancementFile ? [enhancementFile.file.name] : missingFiles)
      : [...missingFiles, ...referenceImages.map(img => img.file.name)];
    if (step === 0 && !referenceText && !copyText && !attachments.length && !sceneryId && contentType === "image") {
      if (pendingSave.current) clearSavedDraft();
      return;
    }
    const save = () => {
      const saved = saveDraft(owner, {
        attachments,
        useBrandReferences,
        contentType,
        step,
        referenceText,
        slideCount,
        postMood,
        aspectRatio,
        imageResolution,
        videoDuration,
        videoResolution,
        useText,
        copyText,
        selectedTextStyleIds,
        useLogo,
        logoPosition,
        contentLanguage,
        sceneryId,
      });
      if (!saved && !warned.current) {
        warned.current = true;
        toast({ title: t("Draft could not be saved on this device."), variant: "destructive" });
      }
    };
    pendingSave.current = save;
    const handle = setTimeout(() => pendingSave.current?.(), DRAFT_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [
    owner, pendingDraft, missingFiles, referenceImages, enhancementFile, useBrandReferences, t, toast,
    isOpen,
    viewMode,
    contentType,
    step,
    referenceText,
    slideCount,
    postMood,
    aspectRatio,
    imageResolution,
    videoDuration,
    videoResolution,
    useText,
    copyText,
    selectedTextStyleIds,
    useLogo,
    logoPosition,
    contentLanguage,
    sceneryId,
  ]);

  function handleOpenChange(open: boolean) {
    if (viewMode === "generating" && !open) return;
    if (!open) closeCreator();
  }

  function handleNextStep() {
    if (currentStepTitle === "Upload Photo" && !enhancementFile) {
      toast({ title: t("Upload your photo"), variant: "destructive" });
      return;
    }
    if (contentType === "carousel" && currentStepTitle === "Reference" && !referenceText.trim()) {
      document.getElementById("post-reference")?.focus();
      toast({ title: t("Describe your idea"), variant: "destructive" });
      return;
    }
    if (currentStepTitle === "Reference" && missingFiles.length) {
      toast({ title: t("Attach these files again:"), description: missingFiles.join(", "), variant: "destructive" });
      return;
    }
    setIsOthersOpen(false);
    setStep((current) => Math.min(current + 1, totalSteps - 1));
  }

  function handlePreviousStep() {
    setIsOthersOpen(false);
    setStep((current) => Math.max(current - 1, 0));
  }

  function handleSelectPostMood(nextPostMood: string) {
    setPostMood(nextPostMood);
    setIsOthersOpen(false);
  }

  // F5 (D-20) — Continue draft: apply the loaded draft state and dismiss banner.
  function handleContinueDraft() {
    if (!pendingDraft) return;
    setContentType(pendingDraft.contentType);
    const needsFiles = pendingDraft.attachments ?? [];
    setMissingFiles(needsFiles);
    setUseBrandReferences(pendingDraft.useBrandReferences ?? true);
    setStep(pendingDraft.contentType === "enhancement" ? 1 : needsFiles.length
      ? (pendingDraft.contentType === "carousel" ? 2 : 1)
      : Math.min(pendingDraft.step, (pendingDraft.contentType === "carousel" ? CAROUSEL_STEPS :
        pendingDraft.contentType === "video" ? VIDEO_STEPS : IMAGE_STEPS).length - 1));
    setReferenceText(pendingDraft.referenceText);
    setSlideCount(pendingDraft.slideCount);
    setPostMood(pendingDraft.postMood);
    setAspectRatio(pendingDraft.aspectRatio);
    setImageResolution(pendingDraft.imageResolution);
    setVideoDuration(pendingDraft.videoDuration);
    setVideoResolution(pendingDraft.videoResolution);
    setUseText(pendingDraft.useText);
    setCopyText(pendingDraft.copyText);
    setSelectedTextStyleIds(pendingDraft.selectedTextStyleIds);
    setUseLogo(pendingDraft.useLogo);
    setLogoPosition(pendingDraft.logoPosition);
    setContentLanguage(pendingDraft.contentLanguage);
    setSceneryId(pendingDraft.sceneryId);
    setPendingDraft(null);
  }

  // F5 (D-20) — Start fresh: discard draft and dismiss banner.
  function handleStartFresh() {
    clearSavedDraft();
    setPendingDraft(null);
  }

  const { addReferenceFiles, handleRemoveImage, reading } = useReferenceImages(referenceImages, setReferenceImages);
  const { processEnhancementFile, clearEnhancementFile } = useEnhancementUpload(setEnhancementFile);
  useEffect(() => {
    if (enhancementFile && contentType === "enhancement") setMissingFiles([]);
  }, [enhancementFile, contentType]);

  async function handleGenerate() {
    setViewMode("generating");
    setProgress(0);
    setProgressMessage(t("Starting generation..."));

    try {
      const isVideo = contentType === "video";
      const normalizedText = !isVideo && useText ? normalizedCopyText : "";
      const textMode = !isVideo && useText ? detectTextRenderMode(normalizedText) : undefined;

      let resultData: any = null;

      const idempotencyKey = crypto.randomUUID();

      await fetchSSE("/api/generate", {
        reference_text: referenceText.trim() || undefined,
        reference_images: referenceImages.length > 0
          ? referenceImages.map(img => ({
            mimeType: img.file.type,
            data: img.base64
          }))
          : undefined,
        post_mood: postMood,
        use_text: !isVideo ? useText : false,
        copy_text: normalizedText || undefined,
        text_mode: textMode,
        text_style_id: !isVideo && useText && selectedTextStyleIds.length > 0 ? selectedTextStyleIds[0] : undefined,
        text_style_ids: !isVideo && useText && selectedTextStyleIds.length > 0 ? selectedTextStyleIds : undefined,
        aspect_ratio: aspectRatio,
        use_logo: useLogo,
        logo_position: useLogo ? logoPosition : undefined,
        content_language: contentLanguage,
        content_type: contentType,
        image_resolution: !isVideo ? imageResolution : undefined,
        video_resolution: isVideo ? videoResolution : undefined,
        video_duration: isVideo ? videoDuration : undefined,
        use_brand_references: hasBrandReferences ? useBrandReferences : undefined,
        idempotency_key: idempotencyKey,
      }, {
        onProgress: (event) => {
          setProgress(event.progress);
          setProgressMessage(t(event.message));
        },
        onComplete: (data) => {
          resultData = data;
          setProgress(100);
          setProgressMessage(t("Done!"));
        },
      });

      if (!resultData) {
        throw new Error("Generation completed without result data");
      }

      if (resultData.recovered) reportRecovery();
      const generatedPostId = resultData.post_id || resultData.post?.id || "";
      const generatedImageUrl = resultData.image_url || resultData.post?.image_url || "";
      const generatedCaption = resultData.caption || resultData.post?.caption || "";
      const generatedContentType = resultData.content_type || resultData.post?.content_type || contentType;
      const generatedThumbnailUrl = resultData.thumbnail_url || resultData.post?.thumbnail_url || null;

      if (!generatedPostId || !generatedImageUrl) {
        throw new Error("Invalid generate response: missing post_id or image_url");
      }

      markCreated();
      clearSavedDraft();
      // Gallery backfill already generates missing thumbnails without blocking the viewer.
      closeCreator();
      setViewMode("form");
      setContentType(ENABLED_CONTENT_TYPES[0] ?? "image");
      setStep(0);
      setReferenceImages([]);
      setReferenceText("");
      setPostMood(defaultPostMood);
      setCopyText("");
      setSelectedTextStyleIds([]);
      setAspectRatio("1:1");

      openViewer({
        id: generatedPostId,
        user_id: "",
        image_url: generatedImageUrl,
        thumbnail_url: generatedThumbnailUrl,
        content_type: generatedContentType,
        slide_count: null,
        idempotency_key: null,
        caption: generatedCaption,
        ai_prompt_used: null,
        base_image_url: null,
        typography_meta: null,
        generation_params: null,
        status: "generated",
        created_at: new Date().toISOString(),
        expires_at: resultData.expires_at || resultData.post?.expires_at || null,
        trashed_at: null,
        feedback: null,
      });
    } catch (err) {
      handleFailure(err);
    }
  }

  async function handleGenerateCarousel() {
    setViewMode("generating");
    setProgress(0);
    setProgressMessage(t("Starting generation..."));
    setCarouselRequestedCount(slideCount);
    // Pre-seed N pending slides so the thumbnail row renders immediately.
    setCarouselSlides(
      Array.from({ length: slideCount }, (_, i) => ({
        slideNumber: i + 1,
        imageUrl: null,
        failed: false,
      })),
    );
    setCarouselCurrentSlide(0);
    setCarouselStatus(null);
    setCarouselCaption("");
    setCarouselSavedCount(0);

    const idempotencyKey = crypto.randomUUID();
    let completePayload: any = null;

    try {
      await fetchSSE(
        "/api/carousel/generate",
        {
          prompt: referenceText.trim(),
          reference_images: referenceImages.map(img => ({ mimeType: img.file.type, data: img.base64 })),
          slide_count: slideCount,
          aspect_ratio: aspectRatio as "1:1" | "4:5",
          idempotency_key: idempotencyKey,
          content_language: contentLanguage,
          post_mood: postMood,
          text_style_ids: selectedTextStyleIds.length > 0 ? selectedTextStyleIds : undefined,
          use_logo: useLogo,
          logo_position: useLogo ? logoPosition : undefined,
        },
        {
          onProgress: (event) => {
            setProgress(event.progress);
            setProgressMessage(event.message);
            // SERVER SSE CONTRACT (verified against server/routes/carousel.routes.ts mapProgress
            // lines 227-271): per-slide events carry ONLY { phase: `slide_${N}`, message, progress }.
            // The service-level `slide_complete` event has `imageUrl` (carousel-generation.service.ts
            // line 88), but the route's mapProgress does NOT forward that field over SSE — it only
            // emits a sendProgress with phase/message/progress numbers.
            //
            // Therefore: the slide_X phase events update only the spinner state and the failed-slide
            // detection. Real slide image_urls arrive ONLY in the final `complete` payload as
            // `image_urls[]` (route lines 464-471) and are mapped onto carouselSlides AFTER fetchSSE
            // resolves (see code below this block). This is correct per D-19 and the existing
            // server contract — do NOT attempt to extract `image_url` from progress events.
            const slideMatch = event.phase.match(/^slide_(\d+)$/);
            if (slideMatch) {
              const n = parseInt(slideMatch[1], 10);
              setCarouselCurrentSlide(n);
              // Failure detection: route's mapProgress for slide_failed surfaces the message
              // "Slide N retrying or skipped: ..." (carousel.routes.ts line 253). Match those
              // tokens to flip the slot to failed state and show the AlertTriangle icon.
              if (/skipped|retrying/i.test(event.message)) {
                setCarouselSlides((prev) =>
                  prev.map((s) =>
                    s.slideNumber === n ? { ...s, failed: true } : s,
                  ),
                );
              }
            }
          },
          onComplete: (data) => {
            completePayload = data;
            setProgress(100);
            setProgressMessage(t("Done!"));
          },
          onError: (sseError) => {
            // GLRY-05: SSE-level error event. Server may have already saved a partial
            // draft before emitting the error. Increment createdVersion so the gallery
            // refetches — if no draft exists this is a no-op, if a draft exists the new
            // tile becomes visible without a manual reload. The thrown error is still
            // re-raised by fetchSSE and handled by the catch block above (which also
            // toasts the user).
            markCreated();
            console.warn("Carousel SSE error event:", sseError);
          },
        },
      );

      if (!completePayload) {
        throw new Error("Carousel generation completed without result data");
      }

      const imageUrls: string[] = completePayload.image_urls ?? [];
      const savedCount: number = completePayload.saved_slide_count ?? imageUrls.length;
      const status = savedCount < slideCount ? "draft" : completePayload.status ?? "completed";
      const caption: string = completePayload.caption ?? "";

      const byNumber = new Map<number, string>((completePayload.slides ?? []).map(
        (slide: { slide_number: number; image_url: string }) => [slide.slide_number, slide.image_url],
      ));
      if (!byNumber.size && !imageUrls.length) throw new Error("Check your gallery before retrying.");
      setCarouselSlides(prev => prev.map(s => {
        const imageUrl = byNumber.size ? byNumber.get(s.slideNumber) : imageUrls[s.slideNumber - 1];
        return { ...s, imageUrl: imageUrl ?? null, failed: !imageUrl };
      }));
      setCarouselCaption(caption);
      if (completePayload.recovered) reportRecovery();
      setCarouselStatus(status);
      setCarouselSavedCount(savedCount);

      markCreated();
      clearSavedDraft(); // F5 (D-21) — successful generation: discard the draft.
      setViewMode("result");
    } catch (err) {
      handleFailure(err);
    }
  }

  async function handleGenerateEnhancement() {
    if (!enhancementFile || !sceneryId) return;

    setViewMode("generating");
    setProgress(0);
    setProgressMessage(t("Applying scenery and enhancing details…"));

    const idempotencyKey = crypto.randomUUID();
    let completePayload: any = null;

    try {
      await fetchSSE(
        "/api/enhance",
        {
          scenery_id: sceneryId,
          idempotency_key: idempotencyKey,
          image: {
            mimeType: enhancementFile.mimeType,
            data: enhancementFile.base64,
          },
        },
        {
          onProgress: (event) => {
            setProgress(event.progress);
            setProgressMessage(event.message);
          },
          onComplete: (data) => {
            completePayload = data;
            setProgress(100);
            setProgressMessage(t("Done!"));
          },
        },
      );

      if (!completePayload) {
        throw new Error("Enhancement completed without result data");
      }

      if (completePayload.recovered) reportRecovery();
      const generatedPostId = completePayload.post?.id || completePayload.post_id || "";
      const generatedImageUrl = completePayload.image_url || completePayload.post?.image_url || "";
      const generatedCaption = completePayload.caption || completePayload.post?.caption || "";

      if (!generatedPostId || !generatedImageUrl) {
        throw new Error("Invalid enhance response: missing post id or image_url");
      }

      markCreated();
      clearSavedDraft();
      // D-20 — same handoff as Image: openViewer with the persisted post.
      closeCreator();
      setViewMode("form");
      setContentType(ENABLED_CONTENT_TYPES[0] ?? "image");
      setStep(0);
      clearEnhancementFile();
      setSceneryId(null);

      openViewer({
        id: generatedPostId,
        user_id: completePayload.post?.user_id || "",
        image_url: generatedImageUrl,
        thumbnail_url: completePayload.post?.thumbnail_url ?? null,
        content_type: completePayload.post?.content_type || "enhancement",
        slide_count: null,
        idempotency_key: idempotencyKey,
        caption: generatedCaption,
        ai_prompt_used: completePayload.post?.ai_prompt_used ?? null,
        base_image_url: null,
        typography_meta: null,
        generation_params: null,
        status: completePayload.post?.status ?? "generated",
        created_at: completePayload.post?.created_at || new Date().toISOString(),
        expires_at: completePayload.post?.expires_at ?? null,
        trashed_at: null,
        feedback: null,
      });
    } catch (err) {
      handleFailure(err);
    }
  }

  function handleCreateAnother() {
    setUseText(true);
    setUseBrandReferences(true);
    setViewMode("form");
    setContentType(ENABLED_CONTENT_TYPES[0] ?? "image");
    setStep(0);
    setReferenceImages([]);
    setReferenceText("");
    setPostMood(defaultPostMood);
    setCopyText("");
    setSelectedTextStyleIds([]);
    setUseLogo(false);
    setLogoPosition("bottom-right");
    setAspectRatio("1:1");
    setProgress(0);
    setProgressMessage("");
    setIsOthersOpen(false);
    setSlideCount(3);
    setCarouselSlides([]);
    setCarouselCaption("");
    setCarouselSavedCount(0);
    setCarouselRequestedCount(0);
    setCarouselStatus(null);
    setCarouselCurrentSlide(0);
    setEnhancementFile((prev) => {
      if (prev?.preview) URL.revokeObjectURL(prev.preview);
      return null;
    });
    setSceneryId(null);
  }

  function renderStepContent() {
    // Content Type Selection
    if (currentStepTitle === "Content Type") {
      const isVideoLocked = !usesOwnApiKey && creditStatus && (
        creditStatus.free_generations_remaining > 0 ||
        creditStatus.denial_reason === "upgrade_required" ||
        creditStatus.balance_micros <= 0
      );
      // Effective types: hide Enhancement when no active sceneries (D-15).
      const effectiveTypes = ENABLED_CONTENT_TYPES.filter(
        (ct) => ct !== "enhancement" || enhancementAvailable,
      );
      const selectType = (type: ContentType) => {
        if (type === "video") {
          if (isVideoLocked) {
            setIsUpgradeOpen(true);
            return;
          }
          setContentType("video");
          const formats = catalog.video_formats?.length ? catalog.video_formats : (DEFAULT_STYLE_CATALOG.video_formats || []);
          setAspectRatio(formats[0]?.value ?? "9:16");
          return;
        }
        if (contentType !== type) {
          setStep(0);
        }
        setContentType(type);
        const formats = catalog.post_formats?.length ? catalog.post_formats : (DEFAULT_STYLE_CATALOG.post_formats || []);
        if (type === "carousel" && !["1:1", "4:5"].includes(aspectRatio)) setAspectRatio("1:1");
        if (type === "image" && !formats.some(f => f.value === aspectRatio)) setAspectRatio(formats[0]?.value ?? "1:1");
      };
      const typeOptions: Record<ContentType, { icon: typeof ImageIcon; label: string; description: string }> = {
        image: { icon: ImageIcon, label: "Image", description: "Static image for social media posts" },
        video: { icon: VideoIcon, label: "Video", description: isVideoLocked ? "Upgrade to create videos" : "AI-generated video content" },
        carousel: { icon: LayoutPanelTop, label: "Carousel", description: "Multi-slide Instagram carousel" },
        enhancement: { icon: Sparkles, label: "Enhancement", description: "AI-enhanced product photo" },
      };
      return (
        <div className="space-y-field">
          <StepIntro title={t("Choose what to create")} description={t("Select the type of content you want to generate with AI.")} />
          <div className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
            {effectiveTypes.map((type) => (
              <Choice key={type} selected={contentType === type} onClick={() => selectType(type)} data-testid={`content-type-${type}`}
                className="flex items-center gap-4 p-4 sm:flex-col sm:py-7 sm:text-center">
                <IconTile icon={typeOptions[type].icon} size="lg" active={contentType === type} />
                <span>
                  <span className="block font-medium">{t(typeOptions[type].label)}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">{t(typeOptions[type].description)}</span>
                </span>
                {type === "video" && isVideoLocked && <Badge variant="warning" className="absolute right-2 top-2">{t("Upgrade")}</Badge>}
              </Choice>
            ))}
          </div>

          {CONTENT_TYPE_ENABLED.enhancement && !enhancementAvailable && (
            <p className="text-center text-xs text-muted-foreground">
              {t("Photo enhancement is currently unavailable.")}
            </p>
          )}
        </div>
      );
    }

    // Upload Photo (Enhancement branch)
    if (currentStepTitle === "Upload Photo") {
      return (
        <div className="space-y-field">
          <StepIntro title={t("Upload your photo")} description={t("Upload a product photo to enhance. Any aspect ratio accepted — max 5 MB.")} />
          <MediaDropzone className="aspect-video h-auto" label={t("Click to upload")} icon={ImagePlus} testId="enhancement-upload-zone"
            hint={t("JPEG, PNG, WEBP · max 5 MB · Any aspect ratio accepted")} accept="image/jpeg,image/png,image/webp"
            previewUrl={enhancementFile?.preview} onFiles={([file]) => processEnhancementFile(file)} onRemove={clearEnhancementFile} />
          {enhancementFile && <p className="truncate text-xs text-muted-foreground">{enhancementFile.file.name}</p>}
        </div>
      );
    }

    // Scenery Picker (Enhancement branch)
    if (currentStepTitle === "Scenery Picker") {
      return (
        <div className="space-y-field">
          <StepIntro title={t("Choose a scenery")} description={t("Select the background environment for your product.")} />
          <div className="grid max-h-[24rem] grid-cols-2 gap-3 overflow-y-auto p-0.5 sm:grid-cols-3">
            {activeSceneries.map((scenery) => (
              <Choice key={scenery.id} selected={sceneryId === scenery.id} onClick={() => setSceneryId(scenery.id)}
                className="overflow-hidden p-0" data-testid={`scenery-${scenery.id}`}>
                <span className="flex aspect-video items-center justify-center bg-muted">
                  {scenery.preview_image_url
                    ? <img src={scenery.preview_image_url} alt="" className="h-full w-full object-cover" />
                    : <ImageIcon className="size-6 text-muted-foreground" aria-hidden="true" />}
                </span>
                <span className="block p-3">
                  <span className="block truncate text-sm font-medium">{scenery.label}</span>
                  <span className="line-clamp-1 text-xs text-muted-foreground">{scenery.prompt_snippet.split("\n")[0]}</span>
                </span>
              </Choice>
            ))}
          </div>
        </div>
      );
    }

    // Slides (Carousel branch only)
    if (currentStepTitle === "Slides") {
      const counts = [3, 4, 5, 6, 7, 8];
      return (
        <div className="space-y-field">
          <StepIntro title={t("How many slides?")} description={t("Choose how many slides to generate. All slides share one consistent visual style.")} />
          <div className="grid grid-cols-6 gap-2">
            {counts.map((n) => (
              <Choice key={n} selected={slideCount === n} onClick={() => setSlideCount(n)} data-testid={`slide-count-${n}`}
                className="aspect-square p-0 text-center font-display text-xl font-bold">{n}</Choice>
            ))}
          </div>
        </div>
      );
    }

    // Reference Material
    if (currentStepTitle === "Reference") {
      return (
        <div className="space-y-field">
          <VoiceTextField id="post-reference" label={t("Describe your idea")} value={referenceText} onChange={setReferenceText}
            hint={t("Share business style, colors, post mood, and specific elements. Short and sweet works great.")}
            placeholder={t("For example: modern style, bold colors, confident mood, product in focus, clean background.")}
            className="min-h-36" data-testid="input-reference" />
          <FormField label={t("Add Reference")} optional>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {referenceImages.map((img) => (
                <div key={img.id} className="relative aspect-square overflow-hidden rounded-xl border">
                  <img src={img.preview} alt={img.file.name} className="h-full w-full object-cover" />
                  <Button type="button" variant="overlay" size="icon" className="absolute right-1.5 top-1.5 h-7 w-7"
                    aria-label={`${t("Remove")} ${img.file.name}`} onClick={() => handleRemoveImage(img.id)}><X aria-hidden="true" /></Button>
                </div>
              ))}
              {referenceImages.length < 4 && (
                <MediaDropzone className="aspect-square h-auto" label={t("Add Reference")} hint={t("Up to 5MB")} icon={ImagePlus} multiple
                  accept="image/png,image/jpeg,image/webp" pending={reading} onFiles={async files => {
                    const added = await addReferenceFiles(files);
                    setMissingFiles(old => old.filter(name => !added.includes(name)));
                  }} />
              )}
            </div>
          </FormField>
        </div>
      );
    }

    if (currentStepTitle === "Post Mood") {
      return (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {featuredPostMoods.map(({ id, label, description }) => (
            <IconChoice key={id} icon={POST_MOOD_ICONS[id] || Sparkles} label={t(label)} description={t(description)}
              selected={postMood === id} onClick={() => handleSelectPostMood(id)} className="min-h-32" data-testid={`post-mood-${id}`} />
          ))}
          <Popover open={isOthersOpen} onOpenChange={setIsOthersOpen}>
            <PopoverTrigger asChild>
              <IconChoice icon={Plus} label={t("Others")} selected={isOthersOpen || isSelectedInExtraPostMoods}
                disabled={extraPostMoods.length === 0} className="min-h-32" data-testid="post-mood-others"
                description={isSelectedInExtraPostMoods && selectedPostMood ? t(selectedPostMood.label)
                  : extraPostMoods.length > 0 ? t("See extra moods") : t("No extras yet")} />
            </PopoverTrigger>
            <PopoverContent align="start" className="w-[min(24rem,calc(100vw-2rem))] p-3">
              <p className="mb-3 text-sm font-medium">{t("Other Post Moods")}</p>
              <div className="grid max-h-72 gap-2 overflow-y-auto p-0.5 sm:grid-cols-2">
                {extraPostMoods.map(({ id, label, description }) => (
                  <TextChoice key={`extra-${id}`} className="p-3" label={t(label)} description={t(description)} selected={postMood === id}
                    onClick={() => handleSelectPostMood(id)} data-testid={`post-mood-extra-${id}`} />
                ))}
              </div>
            </PopoverContent>
          </Popover>
        </div>
      );
    }

    // Text on Image (image only, skipped for video)
    if (currentStepTitle === "Text on Image") {
      return (
        <div className="space-y-field">
          <div className="grid gap-2 sm:grid-cols-2">
            <TextChoice selected={useText} onClick={() => setUseText(true)} label={t("With Text")} description={t("Add headline & subtext")} />
            <TextChoice selected={!useText} label={t("No Text")} description={t("Image only")} onClick={() => setUseText(false)} />
          </div>
          {useText && (
            <>
              <VoiceTextField id="post-copy" label={t("Your text")} value={copyText} onChange={setCopyText}
                placeholder={t("Example: 'Big Sale Tomorrow! Don't miss out - 50% off everything.'")} data-testid="input-copy-text" />
              <TypographySelector
                availableStyles={availableTextStyles}
                selectedIds={selectedTextStyleIds}
                onChange={setSelectedTextStyleIds}
                open={isTextStylePickerOpen}
                onOpenChange={setIsTextStylePickerOpen}
              />
            </>
          )}
        </div>
      );
    }

    // Logo Placement (image only, skipped for video)
    if (currentStepTitle === "Logo Placement") {
      return (
        <LogoPicker useLogo={useLogo} onUseLogo={setUseLogo} position={logoPosition} onPosition={(value) => setLogoPosition(value as typeof logoPosition)}
          ratio={aspectRatio} testIdPrefix="logo-position-" />
      );
    }

    // Format / Size (last step for image, video, and carousel)
    const baseFormats = contentType === "video"
      ? (catalog.video_formats?.length ? catalog.video_formats : (DEFAULT_STYLE_CATALOG.video_formats || []))
      : (catalog.post_formats?.length ? catalog.post_formats : (DEFAULT_STYLE_CATALOG.post_formats || []));
    const availableFormats = contentType === "carousel"
      ? baseFormats.filter((f) => f.value === "1:1" || f.value === "4:5")
      : baseFormats;

    const isHighResVideo = videoResolution === "1080p" || videoResolution === "4k";

    return (
      <div className="space-y-field">
        <FormatPicker formats={availableFormats} value={aspectRatio} onChange={(value) => setAspectRatio(value as typeof aspectRatio)}
          testId={(value) => `format-${value.replace(":", "x")}`} />

        {contentType === "carousel" && (
          <p className="text-sm text-muted-foreground">{t("All slides in this carousel share the same format.")}</p>
        )}

        {RESOLUTION_PICKER_ENABLED && contentType === "image" && (
          <FormField label={t("Resolution")}>
            <div className="flex flex-wrap gap-2">
              {(["512px", "1K", "2K", "4K"] as const).map((res) => {
                const isResLocked = !usesOwnApiKey && (res === "2K" || res === "4K") && creditStatus && (
                  creditStatus.free_generations_remaining > 0 ||
                  creditStatus.denial_reason === "upgrade_required" ||
                  creditStatus.balance_micros <= 0
                );
                return (
                  <Choice key={res} shape="pill" selected={imageResolution === res} className={cn(isResLocked && "opacity-50")}
                    onClick={() => isResLocked ? setIsUpgradeOpen(true) : setImageResolution(res)}>{res}</Choice>
                );
              })}
            </div>
          </FormField>
        )}

        {contentType === "video" && (
          <div className="grid gap-5 sm:grid-cols-2">
            <FormField label={t("Duration")}>
              <div className="flex flex-wrap gap-2">
                {(["4", "6", "8"] as const).map((dur) => (
                  <Choice key={dur} shape="pill" selected={videoDuration === dur} disabled={isHighResVideo && dur !== "8"}
                    onClick={() => setVideoDuration(dur)}>{dur}s</Choice>
                ))}
              </div>
            </FormField>
            <FormField label={t("Resolution")} hint={isHighResVideo && t("High resolution requires 8s duration.")}>
              <div className="flex flex-wrap gap-2">
                {(["720p", "1080p", "4k"] as const).map((res) => (
                  <Choice key={res} shape="pill" selected={videoResolution === res} onClick={() => {
                    setVideoResolution(res);
                    if (res === "1080p" || res === "4k") setVideoDuration("8");
                  }}>{res}</Choice>
                ))}
              </div>
            </FormField>
          </div>
        )}
      </div>
    );
  }

  const canGenerateCarousel =
    referenceText.trim() !== "" &&
    slideCount >= 3 && slideCount <= 8 &&
    (aspectRatio === "1:1" || aspectRatio === "4:5") &&
    postMood.trim() !== "";

  const canGenerateEnhancement =
    enhancementFile !== null &&
    sceneryId !== null;

  const canGenerate = (() => {
    if (reading || missingFiles.length) return false;
    if (contentType === "carousel") return canGenerateCarousel;
    if (contentType === "enhancement") return canGenerateEnhancement;
    return true;
  })();

  const generateButtonLabel = contentType === "carousel"
    ? t("Generate Carousel")
    : contentType === "enhancement"
      ? t("Enhance Photo")
      : contentType === "video"
        ? t("Generate Video")
        : t("Generate Post");

  const handleGenerateClick = async () => {
    if (submitting.current || pendingDraft || !canGenerate) return;
    pendingSave.current?.();
    submitting.current = true;
    try {
      if (contentType === "carousel") await handleGenerateCarousel();
      else if (contentType === "enhancement") await handleGenerateEnhancement();
      else await handleGenerate();
    } finally {
      submitting.current = false;
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent showCloseButton={viewMode === "form"} className="max-w-2xl overflow-x-hidden" data-testid="dialog-post-creator">
        <AnimatePresence mode="wait">
          {viewMode === "form" && (
            <motion.div
              key={`step-${step}`}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
            >
              <StepHeader title={t(currentStepTitle)} description={t("Complete one choice at a time to build your post.")} step={step} total={totalSteps} />

              {pendingDraft && (
                <div role="region" aria-label={t("Continue where you left off?")} data-testid="draft-restore-banner"
                  className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/40 py-2.5 pl-4 pr-2.5 text-sm">
                  {t("Continue where you left off?")}
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="sm" onClick={handleStartFresh} data-testid="draft-start-fresh">{t("Start fresh")}</Button>
                    <Button variant="secondary" size="sm" onClick={handleContinueDraft} data-testid="draft-continue">{t("Continue draft")}</Button>
                  </div>
                </div>
              )}

              {!pendingDraft && <>
              {missingFiles.length > 0 && <Alert className="mt-4"><AlertDescription className="break-words">
                {t("Attach these files again:")} {missingFiles.join(", ")}
                <Button type="button" size="sm" variant="ghost" onClick={() => setMissingFiles([])}>{t("Dismiss")}</Button>
              </AlertDescription></Alert>}
              <div className="mt-6">{renderStepContent()}</div>

              <div className="mt-7 flex items-end justify-between gap-3">
                {step > 0 ? (
                  <Button
                    variant="ghost"
                    onClick={handlePreviousStep}
                    data-testid="button-step-back"
                  >
                    <ChevronLeft aria-hidden="true" />
                    {t("Back")}
                  </Button>
                ) : (
                  <div className="w-[180px]">
                    <ContentLanguageSelect
                      value={contentLanguage}
                      onChange={setContentLanguage}
                      label=""
                    />
                  </div>
                )}

                {step < totalSteps - 1 ? (
                  <Button disabled={reading} onClick={handleNextStep} data-testid="button-step-next">
                    {t("Next")}
                    <ChevronRight aria-hidden="true" />
                  </Button>
                ) : (
                  <div className="flex flex-col items-end gap-3">
                    {creditStatus && creditStatus.free_generations_remaining > 0 && (
                      <p className="text-xs text-muted-foreground">
                        {`${creditStatus.free_generations_remaining} ${t("free generation remaining")}`}
                      </p>
                    )}
                    {hasBrandReferences && contentType === "image" && (
                      <div className="flex items-center gap-2">
                        <Label htmlFor="use-brand-references" className="text-muted-foreground">{t("Use my style references")}</Label>
                        <Switch id="use-brand-references" checked={useBrandReferences} onCheckedChange={setUseBrandReferences} data-testid="checkbox-use-brand-references" />
                      </div>
                    )}
                    <Button variant="brand" onClick={handleGenerateClick} disabled={!canGenerate} data-testid="button-generate">
                      <Sparkles aria-hidden="true" />
                      {generateButtonLabel}
                    </Button>
                  </div>
                )}
              </div>
              </>}
            </motion.div>
          )}

          {viewMode === "generating" && (
            <motion.div
              key="generating"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="py-8"
            >
              <DialogTitle className="sr-only">{t("Creating Your Post")}</DialogTitle>
              <GeneratingLoader
                progress={progress}
                title={contentType === "enhancement" ? t("Enhancing Your Photo")
                  : contentType === "carousel" ? t("Creating Your Carousel") : t("Creating Your Post")}
                message={contentType === "carousel" && carouselRequestedCount > 0
                  ? t("Generating slide {n} of {total}…").replace("{n}", String(Math.max(carouselCurrentSlide, 1))).replace("{total}", String(carouselRequestedCount))
                  : progressMessage ? t(progressMessage) : ""}
              />
              {contentType === "carousel" && carouselRequestedCount > 0 && (
                <div className="mt-8 flex flex-wrap justify-center gap-2">
                  {carouselSlides.map((slide) => {
                    const isCurrent = slide.slideNumber === carouselCurrentSlide && !slide.imageUrl && !slide.failed;
                    const isFailed = slide.failed && !slide.imageUrl;
                    return (
                      <div key={slide.slideNumber} role={isFailed ? "img" : undefined}
                        aria-label={isFailed ? t("Slide {n} failed").replace("{n}", String(slide.slideNumber)) : undefined}
                        className={cn("relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-lg bg-muted text-sm tabular-nums text-muted-foreground",
                          isCurrent && "ring-2 ring-primary", isFailed && "bg-destructive/15 text-destructive")}>
                        {slide.imageUrl ? <img src={slide.imageUrl} className="h-full w-full object-cover" alt={`Slide ${slide.slideNumber}`} />
                          : isFailed ? <AlertTriangle className="size-5" aria-hidden="true" />
                          : isCurrent ? <Spinner className="size-5 text-primary" /> : slide.slideNumber}
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.div>
          )}

          {viewMode === "result" && contentType === "carousel" && (
            <motion.div
              key="result"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              className="relative flex flex-col"
            >
              <DialogTitle className="mb-5">{t("Carousel Ready")}</DialogTitle>

              {carouselStatus === "draft" && (
                <Alert variant="warning" className="mb-4">
                  <AlertTriangle aria-hidden="true" />
                  <AlertDescription>
                    {t("Only {n} of {requested} slides were generated. Your post was saved as a draft.")
                      .replace("{n}", String(carouselSavedCount))
                      .replace("{requested}", String(carouselRequestedCount))}
                  </AlertDescription>
                </Alert>
              )}

              {(() => {
                const visibleSlides = carouselSlides.filter((s) => !!s.imageUrl);
                return (
                  <div className={`grid ${gridColsForCount(visibleSlides.length)} gap-2 mb-6`}>
                    {visibleSlides.map((s) => (
                      <div
                        key={s.slideNumber}
                        className="relative rounded-lg overflow-hidden aspect-square bg-muted cursor-zoom-in"
                        data-testid={`result-slide-${s.slideNumber}`}
                        onMouseEnter={() => setHoveredSlideUrl(s.imageUrl!)}
                        onMouseLeave={() => setHoveredSlideUrl(null)}
                        onFocus={() => setHoveredSlideUrl(s.imageUrl!)}
                        onBlur={() => setHoveredSlideUrl(null)}
                        tabIndex={0}
                        aria-label={t("Slide preview")}
                      >
                        <img
                          src={s.imageUrl!}
                          alt={`Slide ${s.slideNumber}`}
                          className="w-full h-full object-cover"
                        />
                        <Badge variant="overlay" className="absolute bottom-1.5 left-1.5" aria-hidden="true">{s.slideNumber}</Badge>
                      </div>
                    ))}
                  </div>
                );
              })()}

              <AnimatePresence>
                {hoveredSlideUrl && (
                  <motion.div
                    key="hover-preview"
                    initial={{ opacity: 0, scale: 0.96 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    transition={{ duration: 0.15 }}
                    className="pointer-events-none absolute right-8 top-1/2 -translate-y-1/2 z-50 rounded-xl overflow-hidden shadow-2xl ring-1 ring-border bg-card"
                    style={{ width: "min(55%, 480px)", aspectRatio: "1 / 1" }}
                    data-testid="hover-preview-overlay"
                    aria-hidden="true"
                  >
                    <img
                      src={hoveredSlideUrl}
                      alt=""
                      className="w-full h-full object-cover"
                    />
                  </motion.div>
                )}
              </AnimatePresence>

              <p className="mb-2 text-sm font-medium">{t("Caption")}</p>
              <div className="mb-6 max-h-36 w-full overflow-y-auto whitespace-pre-wrap rounded-xl border bg-muted/40 p-4 text-sm leading-relaxed">
                {carouselCaption}
              </div>

              <div className="flex items-center justify-between gap-3 mt-2">
                <Button
                  variant="ghost"
                  onClick={() => {
                    clearSavedDraft(); // F5 (D-22) — Generate Another after success: discard draft
                    handleCreateAnother();
                  }}
                  data-testid="carousel-generate-another"
                >
                  {t("Generate Another")}
                </Button>
                <Button
                  onClick={() => {
                    clearSavedDraft(); // F5 (D-22) — Save & Close after success: discard draft
                    closeCreator();
                  }}
                  data-testid="carousel-save-close"
                >
                  {t("Save & Close")}
                </Button>
              </div>
            </motion.div>
          )}

        </AnimatePresence>
      </DialogContent>
      <AddCreditsModal open={isAddCreditsOpen} onOpenChange={setIsAddCreditsOpen} />
      <UpgradePlanModal open={isUpgradeOpen} onOpenChange={setIsUpgradeOpen} />
    </Dialog>
  );
}
