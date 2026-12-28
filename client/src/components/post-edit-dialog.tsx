import { Switch } from "@/components/ui/switch";
import { FormField, SettingRow } from "@/components/ui/form-field";
import { Alert } from "@/components/ui/alert";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ContentLanguageSelect } from "@/components/ui/ContentLanguageSelect";
import { GeneratingLoader } from "@/components/ui/generating-loader";
import { TypographySelector } from "@/components/ui/typography-selector";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { usePostCreator } from "@/lib/post-creator";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { fetchSSE } from "@/lib/sse-fetch";
import { DEFAULT_STYLE_CATALOG, type GenerationParams, type StyleCatalog, type SupportedLanguage } from "@shared/schema";
import { FormatPicker, IconChoice, LogoPicker, StepHeader, StepIntro, TextChoice, VoiceTextField } from "@/components/post-form-parts";
import { ChevronLeft, ChevronRight, Sparkles, Palette, LayoutGrid, ScanEye, Brush, ImagePlus } from "lucide-react";

interface EditPostDialogProps {
  open: boolean;
  postId: string | null;
  contentType?: "image" | "video" | "carousel-slide";
  /** Required when contentType === "carousel-slide" */
  slideId?: string | null;
  versionId?: string | null;
  /** 0-based slide index; used only for the slide-1 drift warning */
  slideIndex?: number;
  /**
   * Phase 23 (POL-05): the post's persisted generation parameters; pre-fills
   * the Format and Logo controls instead of generic defaults.
   */
  generationParams?: GenerationParams | null;
  onOpenChange: (open: boolean) => void;
  onGenerated: (result: {
    version_number: number;
    caption?: string;
    image_url: string;
    slide_id?: string;
    thumbnail_url?: string | null;
  }) => Promise<void> | void;
}

type TextEditMode = "keep" | "improve" | "replace" | "remove";

const IMAGE_EDIT_STEPS = [
  "Edit Goal",
  "Text on Image",
  "Format & Logo",
];

const VIDEO_EDIT_STEPS = [
  "Edit Goal",
];

// CRSL-10: carousel slides have no on-image text in v1.1 — single step only
const CAROUSEL_SLIDE_EDIT_STEPS = ["Edit Goal"];

const FOCUS_AREAS = [
  { id: "subject", label: "Main Subject", icon: ScanEye },
  { id: "background", label: "Background", icon: ImagePlus },
  { id: "colors", label: "Colors", icon: Palette },
  { id: "style", label: "Style", icon: Brush },
  { id: "composition", label: "Composition", icon: LayoutGrid },
];

export function PostEditDialog({
  open,
  postId,
  contentType = "image",
  slideId = null,
  versionId,
  slideIndex,
  generationParams,
  onOpenChange,
  onGenerated,
}: EditPostDialogProps) {
  const isVideo = contentType === "video";
  const isCarouselSlide = contentType === "carousel-slide";
  const STEP_TITLES = isCarouselSlide
    ? CAROUSEL_SLIDE_EDIT_STEPS
    : isVideo
      ? VIDEO_EDIT_STEPS
      : IMAGE_EDIT_STEPS;
  const TOTAL_STEPS = STEP_TITLES.length;
  const { toast } = useToast();
  const { t } = useTranslation();
  const { contentLanguage } = usePostCreator();

  const [step, setStep] = useState(0);
  const [viewMode, setViewMode] = useState<"form" | "generating">("form");
  const [goalText, setGoalText] = useState("");
  const [focusAreas, setFocusAreas] = useState<string[]>([]);
  const [focusDetails, setFocusDetails] = useState("");
  const [textEditMode, setTextEditMode] = useState<TextEditMode>("keep");
  const [replacementText, setReplacementText] = useState("");
  const [preserveLayout, setPreserveLayout] = useState(false);
  const [extraNotes, setExtraNotes] = useState("");
  const [progress, setProgress] = useState(0);
  const [progressMessage, setProgressMessage] = useState("");
  const [editLanguage, setEditLanguage] = useState<SupportedLanguage>("en");
  // Phase 23 (POL-05): Format & Logo controls, pre-filled from generationParams.
  const [aspectRatio, setAspectRatio] = useState<string>("1:1");
  const [useLogo, setUseLogo] = useState(false);
  const [logoPosition, setLogoPosition] = useState<string>("bottom-right");
  const [selectedTextStyleIds, setSelectedTextStyleIds] = useState<string[]>([]);
  const [isTextStylePickerOpen, setIsTextStylePickerOpen] = useState(false);
  const { data: styleCatalog } = useQuery<StyleCatalog>({
    queryKey: ["/api/style-catalog"],
    enabled: open && !isVideo,
  });
  const catalog = styleCatalog || DEFAULT_STYLE_CATALOG;
  const availableTextStyles = catalog.text_styles?.length
    ? catalog.text_styles
    : (DEFAULT_STYLE_CATALOG.text_styles || []);
  const selectedTextStyles = availableTextStyles.filter((item) => selectedTextStyleIds.includes(item.id));

  useEffect(() => {
    if (open) {
      setEditLanguage(generationParams?.content_language ?? contentLanguage);
      // Phase 23 (POL-05): the dialog opens showing what the post was ACTUALLY
      // generated with, instead of generic defaults.
      setAspectRatio(generationParams?.aspect_ratio ?? "1:1");
      setUseLogo(generationParams?.use_logo ?? false);
      setLogoPosition(generationParams?.logo_position ?? "bottom-right");
    } else {
      setStep(0);
      setViewMode("form");
      setGoalText("");
      setFocusAreas([]);
      setFocusDetails("");
      setTextEditMode("keep");
      setReplacementText("");
      setPreserveLayout(false);
      setExtraNotes("");
      setProgress(0);
      setProgressMessage("");
      setSelectedTextStyleIds([]);
      setIsTextStylePickerOpen(false);
    }
  }, [contentLanguage, open, generationParams]);

  useEffect(() => {
    const validSelection = selectedTextStyleIds.filter((id) =>
      availableTextStyles.some((item) => item.id === id)
    );
    if (validSelection.length !== selectedTextStyleIds.length) {
      setSelectedTextStyleIds(validSelection);
    }
  }, [availableTextStyles, selectedTextStyleIds]);

  function toggleFocusArea(id: string) {
    setFocusAreas((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    );
  }

  // Phase 23 (TYPO-07): a text-only edit takes the server's compositor-only fast
  // path — no AI image call at all. It qualifies only when the user changed the
  // text step and NOTHING that alters the AI-generated visual concept: no goal,
  // no focus areas/details, no extra notes, no format change, and no logo change
  // versus what the post was generated with. The server independently re-checks
  // (isTextOnlyEdit) and silently falls back to the full pipeline, so a false
  // positive here degrades to a normal edit rather than a wrong result.
  const isTextOnlyEdit = useMemo(() => (
    contentType === "image" &&
    goalText.trim() === "" &&
    focusAreas.length === 0 &&
    focusDetails.trim() === "" &&
    extraNotes.trim() === "" &&
    preserveLayout === false &&
    aspectRatio === (generationParams?.aspect_ratio ?? "1:1") &&
    useLogo === (generationParams?.use_logo ?? false) &&
    logoPosition === (generationParams?.logo_position ?? "bottom-right")
  ), [contentType, goalText, focusAreas, focusDetails, extraNotes, preserveLayout, aspectRatio, useLogo, logoPosition, generationParams]);

  const compiledEditContext = useMemo(() => ({
    goal_text: goalText.trim() || undefined,
    focus_areas: focusAreas.length > 0 ? focusAreas : undefined,
    focus_details: focusDetails.trim() || undefined,
    text_mode: textEditMode,
    replacement_text: replacementText.trim() || undefined,
    text_style_id: textEditMode === "remove" || selectedTextStyleIds.length === 0 ? undefined : selectedTextStyleIds[0],
    text_style_ids: textEditMode === "remove" || selectedTextStyleIds.length === 0 ? undefined : selectedTextStyleIds,
    preserve_layout: preserveLayout,
    extra_notes: extraNotes.trim() || undefined,
    // Phase 23 (POL-05): faithful remake — forward the Format & Logo controls
    // (pre-filled from the post's persisted generation_params) instead of
    // letting the server guess.
    aspect_ratio: aspectRatio as GenerationParams["aspect_ratio"],
    use_logo: useLogo,
    logo_position: useLogo ? (logoPosition as GenerationParams["logo_position"]) : undefined,
    // Phase 23 (TYPO-07): sent as undefined (not false) when not applicable so
    // the payload stays minimal and the server's `=== true` check stays
    // unambiguous.
    text_only: isTextOnlyEdit || undefined,
  }), [
    goalText,
    focusAreas,
    focusDetails,
    textEditMode,
    replacementText,
    selectedTextStyleIds,
    preserveLayout,
    extraNotes,
    aspectRatio,
    useLogo,
    logoPosition,
    isTextOnlyEdit,
  ]);

  const compiledEditPrompt = useMemo(() => {
    const selectedAreas = focusAreas
      .map((id) => FOCUS_AREAS.find((item) => item.id === id)?.label)
      .filter(Boolean)
      .join(", ");

    // Phase 23 (TYPO-06/07): these strings flow into edit_prompt, which the
    // server passes to the AI IMAGE model — which never renders text anymore
    // (the compositor draws all on-image copy separately, deterministically).
    // Previously (pre-Phase-23) these instructed the model on HOW to render
    // text ("Keep the existing text exactly as it is.", "Improve readability
    // and visual hierarchy of the current text while preserving intent.",
    // `Replace current text with this new text: "..."` / "Replace current text
    // with better text aligned to the new visual direction.", "Remove all text
    // from the image.") — replaced below with text-free variants so the image
    // model is never told to draw text.
    const textRules: Record<TextEditMode, string> = {
      keep: "Do not render any text in the image — the current on-image copy is composited separately, unchanged.",
      improve: "Do not render any text in the image — on-image copy is composited separately with improved hierarchy and contrast.",
      replace: "Do not render any text in the image — the new on-image copy is composited separately, exactly as typed.",
      remove: "Do not render any text in the image — on-image copy is composited separately and none will be added.",
    };

    const instructions = [
      `Primary edit goal: ${goalText.trim() || "No specific goal provided."}`,
      selectedAreas ? `Focus areas: ${selectedAreas}.` : "Focus areas: No specific area selected.",
      focusDetails.trim() ? `Focus details: ${focusDetails.trim()}` : "",
      `Text instruction: ${textRules[textEditMode]}`,
      textEditMode !== "remove" && selectedTextStyles.length > 0
        ? `Text style presets: ${selectedTextStyles.map((style) => `${style.label} (${style.description})`).join(", ")}. Use them as a typography system and choose the best fit for headline and support text.`
        : "",
      preserveLayout
        ? "Preserve original composition and element placement as much as possible."
        : "You may update composition if it improves the result.",
      extraNotes.trim() ? `Additional notes: ${extraNotes.trim()}` : "",
      // Phase 23 (TYPO-06): previously conditional on editLanguage ("If text
      // appears in the image, it must be in X" / "...keep it in English.") —
      // now a single unconditional rule since the image model never renders
      // text in any language.
      "Keep the image free of any rendered text.",
    ].filter(Boolean);

    return instructions.join("\n");
  }, [
    extraNotes,
    focusAreas,
    focusDetails,
    goalText,
    preserveLayout,
    selectedTextStyles,
    textEditMode,
  ]);

  const discardEdit = useUnsavedChanges(open && Boolean(goalText || focusDetails || focusAreas.length || replacementText || extraNotes ||
    step > 0 || viewMode === "generating"));

  function handleNextStep() {
    if (textEditMode === "replace" && !replacementText.trim() && STEP_TITLES[step] === "Text on Image") {
      document.getElementById("edit-replacement")?.focus();
      toast({ title: t("Type the exact text to render on the image"), variant: "destructive" });
      return;
    }
    setStep((current) => Math.min(current + 1, TOTAL_STEPS - 1));
  }

  async function handleGenerateEdit() {
    if (!postId || viewMode === "generating") return;
    const hasGoal = goalText.trim() || focusAreas.length || focusDetails.trim() || extraNotes.trim();
    const changedImage = !isVideo && !isCarouselSlide && (textEditMode !== "keep" || selectedTextStyleIds.length ||
      aspectRatio !== (generationParams?.aspect_ratio ?? "1:1") || useLogo !== (generationParams?.use_logo ?? false) ||
      (useLogo && logoPosition !== (generationParams?.logo_position ?? "bottom-right")));
    if (!hasGoal && !changedImage && editLanguage === (generationParams?.content_language ?? contentLanguage)) {
      setStep(0);
      toast({ title: t("Choose what to change before generating an edit."), variant: "destructive" });
      return;
    }
    if (isCarouselSlide && !slideId) return;

    setViewMode("generating");
    setProgress(0);
    setProgressMessage(isCarouselSlide ? t("Starting slide edit...") : isVideo ? t("Preparing video generation...") : t("Starting edit..."));

    try {
      let resultData: any = null;

      const idempotencyKey = crypto.randomUUID();

      const targetUrl = isCarouselSlide ? "/api/carousel/slide/edit" : "/api/edit-post";

      // For carousel slides, omit text_mode / replacement_text / text_style_ids
      // (CRSL-10: carousel v1.1 has no on-image text)
      const carouselEditContext = {
        goal_text: compiledEditContext.goal_text,
        focus_areas: compiledEditContext.focus_areas,
        focus_details: compiledEditContext.focus_details,
        preserve_layout: compiledEditContext.preserve_layout,
        extra_notes: compiledEditContext.extra_notes,
      };

      const body = isCarouselSlide
        ? {
            slide_id: slideId,
            post_id: postId,
            edit_prompt: compiledEditPrompt,
            content_language: editLanguage,
            source: "manual" as const,
            edit_context: carouselEditContext,
          }
        : {
            post_id: postId,
            edit_prompt: compiledEditPrompt,
            content_language: editLanguage,
            source: "manual" as const,
            edit_context: compiledEditContext,
            version_id: versionId,
            idempotency_key: idempotencyKey,
          };

      await fetchSSE(targetUrl, body, {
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

      if (!resultData?.image_url || (!isCarouselSlide && !resultData.version_number)) {
        throw new Error("Check your gallery before retrying.");
      }

      const completePayload = isCarouselSlide
        ? {
            version_number: resultData.version_number,
            image_url: resultData.image_url,
            slide_id: resultData.slide_id,
            thumbnail_url: resultData.thumbnail_url ?? null,
          }
        : {
            version_number: resultData.version_number,
            image_url: resultData.image_url,
          };

      await onGenerated({ ...completePayload, caption: resultData.caption });

      toast({
        title: resultData.recovered ? t("Saved. Check the caption and usage before trying again.") : isCarouselSlide
          ? t("Slide edited successfully")
          : isVideo
            ? t("Video edited successfully")
            : t("Image edited successfully"),
        description: isCarouselSlide ? undefined : `${t("Created version")} v${resultData.version_number}`,
      });

      onOpenChange(false);
      setViewMode("form");
    } catch (err: any) {
      setViewMode("form");
      toast({
        title: t("Edit failed"),
        description: err.message ? t(err.message) : (isCarouselSlide ? t("Could not edit slide") : isVideo ? t("Could not edit video") : t("Could not edit image")),
        variant: "destructive",
      });
    }
  }

  const currentStepTitle = STEP_TITLES[step] || STEP_TITLES[0];

  function renderStepContent() {
    if (currentStepTitle === "Edit Goal") {
      return (
        <div className="space-y-field">
          <FormField label={t("Focus areas")}>
            <div className="grid grid-cols-3 gap-2">
              {FOCUS_AREAS.map((item) => (
                <IconChoice key={item.id} icon={item.icon} label={t(item.label)} selected={focusAreas.includes(item.id)}
                  onClick={() => toggleFocusArea(item.id)} data-testid={`edit-focus-${item.id}`} />
              ))}
            </div>
          </FormField>
          <VoiceTextField id="edit-goal" label={t("What do you want to change?")} value={goalText} onChange={setGoalText}
            placeholder={t("Example: Keep product position, replace background with a clean studio setup, and make the design more premium.")}
            data-testid="edit-goal-text" />
        </div>
      );
    }

    if (currentStepTitle === "Text on Image") {
      // Phase 23 (TYPO-07): copy reconciled to describe deterministic compositing
      // rather than AI-redrawn text — the image model never renders text anymore.
      const textModes: Array<{ id: TextEditMode; title: string; description: string }> = [
        { id: "keep", title: "Keep Text", description: "Re-render the current text exactly as-is" },
        { id: "improve", title: "Re-typeset Text", description: "Same wording, re-composed with cleaner hierarchy and contrast" },
        { id: "replace", title: "Replace Text", description: "Type new text — rendered exactly, character for character" },
        { id: "remove", title: "Remove Text", description: "Deliver the image with no text overlay" },
      ];

      return (
        <div className="space-y-field">
          <StepIntro title={t("Text handling")} description={t("Define how text should be treated in this edited version.")} />
          <div className="grid gap-2 sm:grid-cols-2">
            {textModes.map((mode) => (
              <TextChoice key={mode.id} label={t(mode.title)} description={t(mode.description)} selected={textEditMode === mode.id}
                onClick={() => setTextEditMode(mode.id)} data-testid={`edit-text-mode-${mode.id}`} />
            ))}
          </div>

          {textEditMode === "replace" && (
            <VoiceTextField id="edit-replacement" label={t("Replacement text")} value={replacementText} onChange={setReplacementText}
              placeholder={t("Type the exact text to render on the image")} data-testid="edit-replacement-text"
              hint={t("One line per text block: first line becomes the headline, second the support line, third the call to action.")} />
          )}

          {textEditMode !== "remove" && availableTextStyles.length > 0 && (
            <TypographySelector
              availableStyles={availableTextStyles}
              selectedIds={selectedTextStyleIds}
              onChange={setSelectedTextStyleIds}
              open={isTextStylePickerOpen}
              onOpenChange={setIsTextStylePickerOpen}
            />
          )}
        </div>
      );
    }

    if (currentStepTitle === "Format & Logo") {
      const availableFormats = catalog.post_formats?.length
        ? catalog.post_formats
        : (DEFAULT_STYLE_CATALOG.post_formats || []);

      return (
        <div className="space-y-field">
          <StepIntro title={t("Format & Logo")} description={t("Keeping the original format re-renders text and logo exactly as generated.")} />
          <FormatPicker formats={availableFormats} value={aspectRatio} onChange={(value) => setAspectRatio(value as typeof aspectRatio)}
            testId={(value) => `edit-aspect-ratio-${value.replace(":", "x")}`} />
          <LogoPicker useLogo={useLogo} onUseLogo={setUseLogo} position={logoPosition} onPosition={(value) => setLogoPosition(value as typeof logoPosition)}
            ratio={aspectRatio} testIdPrefix="edit-logo-position-" />
        </div>
      );
    }

    if (currentStepTitle === "Refinement") {
      return (
        <div className="space-y-field">
          <StepIntro title={t("Layout & Notes")} description={t("Fine-tune layout behavior and add optional notes.")} />
          <SettingRow label={t("Preserve Layout")} htmlFor="edit-preserve-layout">
            <Switch id="edit-preserve-layout" checked={preserveLayout} onCheckedChange={setPreserveLayout} data-testid="edit-preserve-layout" />
          </SettingRow>
          <VoiceTextField id="edit-notes" label={t("Additional notes (optional)")} value={extraNotes} onChange={setExtraNotes}
            placeholder={t("Any additional constraints or quality notes...")} data-testid="edit-extra-notes" />
        </div>
      );
    }

    return null;
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (viewMode === "generating") return;
        if (nextOpen || discardEdit()) onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        className="max-w-2xl overflow-x-hidden"
        showCloseButton={viewMode !== "generating"}
        data-testid="dialog-post-edit"
      >
        <AnimatePresence mode="wait">
          {viewMode === "form" ? (
            <motion.div
              key={`edit-step-${step}`}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
            >
              <StepHeader step={step} total={TOTAL_STEPS} description={t("Complete one choice at a time to build your edit request.")}
                title={isCarouselSlide ? t("Edit slide {n}").replace("{n}", String((slideIndex ?? 0) + 1)) : t(currentStepTitle)} />
              {isCarouselSlide && slideIndex === 0 && (
                <Alert variant="warning" className="mt-5">{t("Editing slide 1 may affect the visual style of the rest of the carousel.")}</Alert>
              )}

              <div className="mt-6">{renderStepContent()}</div>

              <div className="mt-7 flex items-end justify-between gap-3">
                {step > 0 ? (
                  <Button
                    variant="ghost"
                    onClick={() => setStep((s) => Math.max(s - 1, 0))}
                  >
                    <ChevronLeft aria-hidden="true" />
                    {t("Back")}
                  </Button>
                ) : (
                  <div className="w-[220px]">
                    <ContentLanguageSelect
                      value={editLanguage}
                      onChange={setEditLanguage}
                      label=""
                    />
                  </div>
                )}

                {step < TOTAL_STEPS - 1 ? (
                  <Button onClick={handleNextStep} data-testid="button-edit-step-next">
                    {t("Next")}
                    <ChevronRight aria-hidden="true" />
                  </Button>
                ) : (
                  <Button variant="brand" onClick={handleGenerateEdit} data-testid="button-generate-edit">
                    <Sparkles aria-hidden="true" />
                    {isCarouselSlide ? t("Edit Slide") : isVideo ? t("Generate Video") : t("Generate Edit")}
                  </Button>
                )}
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="edit-generating"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="py-8"
            >
              <DialogTitle className="sr-only">{t("Creating Your Post")}</DialogTitle>
              <GeneratingLoader title={t("Creating Your Post")} message={progressMessage ? t(progressMessage) : ""} progress={progress} />
            </motion.div>
          )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  );
}
