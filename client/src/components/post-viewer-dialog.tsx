import { useState, useEffect, useRef } from "react";
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { Download, Calendar, Copy, Edit3, ChevronLeft, ChevronRight, Loader2, ImageIcon, VideoIcon, RotateCcw, RefreshCw, Trash2, LayoutPanelTop, X, ThumbsUp, ThumbsDown, Share2 } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { usePostViewer } from "@/lib/post-viewer";
import { supabase } from "@/lib/supabase";
import type { PostVersion, PostSlide, GenerationParams } from "@shared/schema";
import { PostEditDialog } from "@/components/post-edit-dialog";
import { SocialPublishDialog } from "@/components/social-publish-dialog";
import { blobToBase64, extractVideoThumbnailWebp, isVideoUrl } from "@/lib/media";
import { apiRequest } from "@/lib/queryClient";
import { fetchSSE } from "@/lib/sse-fetch";
import { buildQuickRemakeRequest, buildCarouselSlideQuickRemakeRequest } from "@/lib/quick-remake";
import { QuickRemakeGeneratingState } from "@/components/quick-remake-generating-state";
import { ExpirationTimer } from "@/components/expiration-timer";

export function PostViewerDialog() {
    const { viewingPost, openViewer, updateViewingPost, closeViewer } = usePostViewer();
    const { toast } = useToast();
    const { language, t } = useTranslation();

    const [versions, setVersions] = useState<PostVersion[]>([]);
    const [currentVersionIndex, setCurrentVersionIndex] = useState(0);
    const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
    const [isPublishDialogOpen, setIsPublishDialogOpen] = useState(false);
    const [loadingVersions, setLoadingVersions] = useState(false);
    const [isQuickRemaking, setIsQuickRemaking] = useState(false);
    const [isCaptionRemaking, setIsCaptionRemaking] = useState(false);
    const [captionRemakeProgress, setCaptionRemakeProgress] = useState(0);
    const [aiPromptUsed, setAiPromptUsed] = useState<string | null>(null);
    // Phase 23 (POL-05): the post's persisted generation parameters — pre-fills
    // the edit dialog's Format/Logo controls and rides along on quick remake.
    const [generationParams, setGenerationParams] = useState<GenerationParams | null>(null);
    // Phase 26 (POL-09): current thumbs-up/down vote. Seeded from the post
    // object openViewer was called with, then corrected by loadPostPrompt()'s
    // existing fetch (some callers pass a gallery-derived stub without the
    // real persisted value) so the control is accurate when reopened.
    const [feedback, setFeedback] = useState<"up" | "down" | null>(null);
    const [isFeedbackSaving, setIsFeedbackSaving] = useState(false);
    const [liveCaption, setLiveCaption] = useState<string | null>(null);
    const [quickRemakeProgress, setQuickRemakeProgress] = useState(0);
    const [quickRemakeMessage, setQuickRemakeMessage] = useState("");
    const [pendingDeleteVersionIndex, setPendingDeleteVersionIndex] = useState<number | null>(null);
    const [isDeletingVersion, setIsDeletingVersion] = useState(false);
    const captionLoadGuardRef = useRef(0);

    const [carouselSlides, setCarouselSlides] = useState<PostSlide[]>([]);
    const [currentSlideIndex, setCurrentSlideIndex] = useState(0);  // 0-based; UI shows index + 1
    const [loadingSlides, setLoadingSlides] = useState(false);
    const [slidesFetchFailed, setSlidesFetchFailed] = useState(false);

    // Load versions when post changes
    useEffect(() => {
        if (!viewingPost) {
            setVersions([]);
            setCurrentVersionIndex(0);
            setIsEditDialogOpen(false);
            setIsPublishDialogOpen(false);
            setIsQuickRemaking(false);
            setIsCaptionRemaking(false);
            setAiPromptUsed(null);
            setGenerationParams(null);
            setFeedback(null);
            setLiveCaption(null);
            setQuickRemakeProgress(0);
            setQuickRemakeMessage("");
            setPendingDeleteVersionIndex(null);
            setIsDeletingVersion(false);
            setCarouselSlides([]);
            setCurrentSlideIndex(0);
            setLoadingSlides(false);
            setSlidesFetchFailed(false);
            return;
        }

        setAiPromptUsed(viewingPost.ai_prompt_used || null);
        setGenerationParams(viewingPost.generation_params || null);
        setFeedback(viewingPost.feedback ?? null);
        setLiveCaption(viewingPost.caption || null);
        void loadPostPrompt();
        loadVersions();
        if (viewingPost.content_type === "carousel") {
            void loadCarouselSlides();
        }
    }, [viewingPost?.id]);

    async function loadVersions() {
        if (!viewingPost) return;

        setLoadingVersions(true);
        const sb = supabase();
        const { data } = await sb
            .from("post_versions")
            .select("*")
            .eq("post_id", viewingPost.id)
            .order("version_number", { ascending: true });

        setVersions(data || []);
        // Start at latest version (or Original if no versions exist)
        setCurrentVersionIndex(data && data.length > 0 ? data.length : 0);
        setLoadingVersions(false);
    }

    async function loadPostPrompt() {
        if (!viewingPost?.id) return;
        const postId = viewingPost.id;

        const sb = supabase();
        const { data } = await sb
            .from("posts")
            .select("ai_prompt_used, generation_params, feedback")
            .eq("id", postId)
            .single();

        setAiPromptUsed(data?.ai_prompt_used || null);
        setGenerationParams(data?.generation_params || null);
        setFeedback((data?.feedback as "up" | "down" | null) ?? null);
    }

    async function loadCarouselSlides() {
        if (!viewingPost?.id) return;
        const postId = viewingPost.id;
        setLoadingSlides(true);
        setSlidesFetchFailed(false);
        try {
            const sb = supabase();
            const { data, error } = await sb
                .from("post_slides")
                .select("id, post_id, slide_number, image_url, thumbnail_url, created_at")
                .eq("post_id", postId)
                .order("slide_number", { ascending: true });
            if (error) throw error;
            setCarouselSlides((data || []) as PostSlide[]);
            setCurrentSlideIndex(0);
        } catch (err) {
            console.error("Failed to load carousel slides:", err);
            setSlidesFetchFailed(true);
            toast({
                title: t("Could not load slides"),
                description: t("Please try again."),
                variant: "destructive",
            });
        } finally {
            setLoadingSlides(false);
        }
    }

    if (!viewingPost) return null;
    const post = viewingPost;

    // currentVersionIndex: 0 = Original, 1 = v1 (versions[0]), 2 = v2 (versions[1]), etc.
    const isShowingOriginal = currentVersionIndex === 0;
    const selectedVersion = isShowingOriginal ? null : versions[currentVersionIndex - 1];

    const currentOriginalMedia = isShowingOriginal ? post.image_url : (selectedVersion?.image_url || post.image_url);
    const isCurrentVideo = post.content_type === "video" || isVideoUrl(currentOriginalMedia);

    // For videos, show thumbnail as poster; for images, show full image with thumbnail as placeholder
    const currentPreviewMedia = isCurrentVideo
        ? (isShowingOriginal ? post.thumbnail_url : selectedVersion?.thumbnail_url) || null
        : (isShowingOriginal
            ? (post.image_url)
            : (selectedVersion?.image_url || post.image_url));

    // Low-res thumbnail to show instantly while the full image loads
    const currentThumbnailHint = isCurrentVideo
        ? null
        : (isShowingOriginal
            ? (post.thumbnail_url || null)
            : (selectedVersion?.thumbnail_url || null));

    const currentVersionLabel = isShowingOriginal
        ? t("Original")
        : `v${currentVersionIndex}`;

    const totalVersions = versions.length + 1; // +1 for original
    const locale = language === "pt" ? "pt-BR" : language === "es" ? "es-ES" : "en-US";

    function formatDate(dateStr: string) {
        return new Date(dateStr).toLocaleDateString(locale, {
            month: "short",
            day: "numeric",
            year: "numeric",
        });
    }

    async function handleCopyCaption() {
        const caption = liveCaption || post.caption || "";
        if (!caption) return;

        try {
            await navigator.clipboard.writeText(caption);
            toast({ title: t("Caption copied") });
        } catch {
            toast({
                title: t("Copy failed"),
                description: t("Could not copy the caption."),
                variant: "destructive",
            });
        }
    }

    function handlePreviousVersion() {
        setCurrentVersionIndex((idx) => Math.max(0, idx - 1));
    }

    function handleNextVersion() {
        setCurrentVersionIndex((idx) => Math.min(versions.length, idx + 1));
    }

    async function handleRemakeCaption() {
        if (!post.id || isCaptionRemaking) return;
        captionLoadGuardRef.current += 1;
        setIsCaptionRemaking(true);
        setCaptionRemakeProgress(8);
        const progressInterval = setInterval(() => {
            setCaptionRemakeProgress((value) => (value < 90 ? value + 6 : value));
        }, 180);
        try {
            const response = await apiRequest("POST", `/api/posts/${post.id}/remake-caption`, {
                content_language: language,
                version_number: isShowingOriginal ? undefined : currentVersionIndex,
            });
            const payload = await response.json() as { caption?: string };
            if (payload.caption) {
                setCaptionRemakeProgress(100);
                setLiveCaption(payload.caption);
                updateViewingPost({ caption: payload.caption });
                window.dispatchEvent(new CustomEvent("post:caption-updated", {
                    detail: { postId: post.id, caption: payload.caption },
                }));
                toast({ title: t("Caption remade") });
            } else {
                toast({
                    title: t("Caption remake failed"),
                    description: t("Could not remake caption right now."),
                    variant: "destructive",
                });
            }
        } catch (error: any) {
            toast({
                title: t("Caption remake failed"),
                description: String(error?.message || t("Could not remake caption right now.")),
                variant: "destructive",
            });
        } finally {
            clearInterval(progressInterval);
            setIsCaptionRemaking(false);
            setTimeout(() => setCaptionRemakeProgress(0), 220);
        }
    }

    async function handleQuickRemake() {
        if (!post.id || !aiPromptUsed) {
            return;
        }

        // Carousel branch: remake the currently visible slide
        if (post.content_type === "carousel") {
            const activeSlide = carouselSlides[currentSlideIndex];
            if (!activeSlide?.id) {
                toast({ title: t("Slide not ready"), description: t("Please wait for slides to load."), variant: "destructive" });
                return;
            }

            setIsQuickRemaking(true);
            setQuickRemakeProgress(0);
            setQuickRemakeMessage(t("Remaking slide..."));

            const body = buildCarouselSlideQuickRemakeRequest({
                slideId: activeSlide.id,
                postId: post.id,
                contentLanguage: language,
                aiPromptUsed,
            });

            try {
                await fetchSSE(
                    "/api/carousel/slide/edit",
                    body,
                    {
                        onProgress: (p) => {
                            setQuickRemakeProgress(p.progress ?? 0);
                            setQuickRemakeMessage(p.message ?? "");
                        },
                        onComplete: async (data) => {
                            // Splice updated slide into local state (no full reload — RESEARCH.md Pitfall 7)
                            setCarouselSlides((prev) =>
                                prev.map((s, i) =>
                                    i === currentSlideIndex
                                        ? { ...s, image_url: data.image_url, thumbnail_url: data.thumbnail_url ?? s.thumbnail_url }
                                        : s
                                )
                            );
                            // Notify gallery to refetch the post cover thumbnail
                            window.dispatchEvent(new CustomEvent("post:version-created", { detail: { post_id: post.id } }));
                            toast({ title: t("Slide remade"), description: t("Slide {n} updated.").replace("{n}", String(currentSlideIndex + 1)) });
                        },
                        onError: (err) => {
                            toast({ title: t("Quick remake failed"), description: err.message, variant: "destructive" });
                        },
                    }
                );
            } catch (err: any) {
                toast({ title: t("Quick remake failed"), description: String(err?.message || err), variant: "destructive" });
            } finally {
                setIsQuickRemaking(false);
                setQuickRemakeProgress(0);
                setQuickRemakeMessage("");
            }
            return; // do NOT fall through to the image/video branch
        }

        const mediaType = isCurrentVideo ? "video" : "image";
        setIsQuickRemaking(true);
        setQuickRemakeProgress(0);
        setQuickRemakeMessage(t("Starting remake..."));

        try {
            let resultData: any = null;

            await fetchSSE("/api/edit-post",
                buildQuickRemakeRequest({
                    postId: post.id,
                    contentLanguage: language,
                    mediaType,
                    aiPromptUsed,
                    generationParams,
                }),
                {
                    onProgress: (event) => {
                        setQuickRemakeProgress(event.progress);
                        setQuickRemakeMessage(t(event.message));
                    },
                    onComplete: (data) => {
                        resultData = data;
                        setQuickRemakeProgress(100);
                        setQuickRemakeMessage(t("Done!"));
                    },
                }
            );

            if (!resultData) throw new Error("Quick remake completed without result data");

            if (
                isCurrentVideo &&
                post.id &&
                typeof resultData.version_number === "number" &&
                resultData.version_number > 0 &&
                resultData.image_url &&
                !resultData.thumbnail_url
            ) {
                try {
                    const previewBlob = await extractVideoThumbnailWebp(resultData.image_url);
                    const previewBase64 = await blobToBase64(previewBlob);
                    await apiRequest("POST", `/api/posts/${post.id}/thumbnail`, {
                        file: previewBase64,
                        contentType: "image/webp",
                        version_number: resultData.version_number,
                    });
                } catch (previewError) {
                    console.warn("Video version thumbnail generation failed:", previewError);
                }
            }

            await loadVersions();
            if (typeof resultData.version_number === "number") {
                setCurrentVersionIndex(resultData.version_number);
            }
            window.dispatchEvent(new CustomEvent("post:version-created", { detail: { postId: post.id } }));
            toast({ title: t("Quick remake complete") });
        } catch (error: any) {
            const message = String(error?.message || "");
            toast({
                title: t("Quick remake failed"),
                description: message || t("Could not regenerate this image."),
                variant: "destructive",
            });
        } finally {
            setIsQuickRemaking(false);
        }
    }

    // Phase 26 (POL-09): binary, overwritable, clearable thumbs-up/down vote.
    // Clicking the ACTIVE vote clears it to null; clicking the other switches.
    async function handleSetFeedback(value: "up" | "down") {
        if (!post.id || isFeedbackSaving) return;
        const next: "up" | "down" | null = feedback === value ? null : value;
        setIsFeedbackSaving(true);
        try {
            const response = await apiRequest("PATCH", `/api/posts/${post.id}/feedback`, { feedback: next });
            const payload = await response.json() as { feedback?: "up" | "down" | null };
            const saved = payload.feedback ?? next;
            setFeedback(saved);
            updateViewingPost({ feedback: saved });
            toast({ title: saved === null ? t("Feedback removed") : t("Thanks for the feedback") });
        } catch (error: any) {
            toast({
                title: t("Could not save feedback"),
                description: String(error?.message || ""),
                variant: "destructive",
            });
        } finally {
            setIsFeedbackSaving(false);
        }
    }

    async function handleDeleteVersion() {
        if (pendingDeleteVersionIndex === null || isDeletingVersion || !post.id) return;
        // pendingDeleteVersionIndex: 0 = original, 1 = v1, 2 = v2, etc.
        const versionNum = pendingDeleteVersionIndex;
        setIsDeletingVersion(true);
        try {
            await apiRequest("DELETE", `/api/posts/${post.id}/versions/${versionNum}`);
            setPendingDeleteVersionIndex(null);

            // Refetch the post from DB to get the latest state (handles original promotion too)
            const sb = supabase();
            const { data: freshPost } = await sb
                .from("posts")
                .select("id, user_id, image_url, thumbnail_url, content_type, caption, ai_prompt_used, generation_params, status, created_at, expires_at")
                .eq("id", post.id)
                .single();

            if (freshPost) {
                // Re-open viewer with fresh data — this resets versions and index via the useEffect
                closeViewer();
                // Small delay to ensure the close triggers the cleanup useEffect
                await new Promise((resolve) => setTimeout(resolve, 50));
                openViewer(freshPost as any);
            }

            // Notify dashboard to refresh
            window.dispatchEvent(new CustomEvent("post:version-deleted", { detail: { postId: post.id } }));
            toast({ title: t("Version deleted") });
        } catch (error: any) {
            toast({
                title: t("Delete failed"),
                description: String(error?.message || t("Could not delete this version.")),
                variant: "destructive",
            });
        } finally {
            setIsDeletingVersion(false);
        }
    }

    return (
        <>
            <Dialog open={!!viewingPost} onOpenChange={(open) => !open && closeViewer()}>
                <DialogContent
                    className="w-[calc(100%-2rem)] sm:w-full max-w-2xl h-[80vh] max-h-[80vh] p-0 overflow-hidden rounded-xl"
                    data-testid="dialog-post-viewer"
                    showCloseButton={false}
                    onKeyDown={(e) => {
                        if (post.content_type !== "carousel" || carouselSlides.length === 0) return;
                        if (e.key === "ArrowLeft") {
                            e.preventDefault();
                            setCurrentSlideIndex((i) => Math.max(0, i - 1));
                        } else if (e.key === "ArrowRight") {
                            e.preventDefault();
                            setCurrentSlideIndex((i) => Math.min(carouselSlides.length - 1, i + 1));
                        }
                    }}
                >
                    {/* Custom close — distinct circular target, separated from caption-action icons */}
                    <TooltipProvider delayDuration={200}>
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <DialogClose
                                    className="absolute top-3 right-3 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                    data-testid="button-close-post-viewer"
                                >
                                    <X className="h-4 w-4" />
                                    <span className="sr-only">{t("Close")}</span>
                                </DialogClose>
                            </TooltipTrigger>
                            <TooltipContent side="bottom">
                                <p className="text-xs">{t("Close")}</p>
                            </TooltipContent>
                        </Tooltip>
                    </TooltipProvider>
                    <div className="h-full overflow-y-auto p-6">
                        <div className="flex flex-col md:flex-row gap-5 items-start">
                                <div className="w-full md:w-1/2">
                                <div className="mb-3 flex min-h-[28px] flex-col justify-center gap-1.5 pr-12 md:pr-0">
                                    <DialogTitle className="text-left leading-none m-0">{t("Post Details")}</DialogTitle>
                                    <div className="flex items-center gap-3 text-xs text-muted-foreground">
                                        <div className="flex items-center gap-1">
                                            <Calendar className="w-3.5 h-3.5" />
                                            <span>{formatDate(post.created_at)}</span>
                                        </div>
                                    </div>
                                </div>
                                {/* Image/Video/Carousel with version navigation */}
                                <div className="relative rounded-md overflow-hidden bg-muted/50">
                                    {post.content_type === "carousel" ? (
                                        // ── Carousel branch (GLRY-03) ──
                                        loadingSlides ? (
                                            <div className="aspect-square w-full flex items-center justify-center">
                                                <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
                                            </div>
                                        ) : carouselSlides.length > 0 ? (
                                            <img
                                                src={carouselSlides[currentSlideIndex]?.image_url || post.image_url || ""}
                                                alt={t("Slide {n} of {total}")
                                                    .replace("{n}", String(currentSlideIndex + 1))
                                                    .replace("{total}", String(carouselSlides.length))}
                                                className="w-full h-auto object-contain"
                                            />
                                        ) : slidesFetchFailed && post.image_url ? (
                                            // Fallback: show slide-1 cover (post.image_url)
                                            <img
                                                src={post.image_url}
                                                alt={t("Slide {n} of {total}").replace("{n}", "1").replace("{total}", "1")}
                                                className="w-full h-auto object-contain"
                                            />
                                        ) : (
                                            <div className="aspect-square w-full flex items-center justify-center">
                                                <p className="text-sm text-muted-foreground">{t("No slides available.")}</p>
                                            </div>
                                        )
                                    ) : loadingVersions ? (
                                        <div className="aspect-square w-full flex items-center justify-center">
                                            <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
                                        </div>
                                    ) : isCurrentVideo && currentOriginalMedia ? (
                                        <video
                                            src={currentOriginalMedia}
                                            poster={currentPreviewMedia || undefined}
                                            controls
                                            autoPlay
                                            loop
                                            className="w-full h-auto"
                                        />
                                    ) : currentPreviewMedia ? (
                                        <div className="relative">
                                            {currentThumbnailHint && currentThumbnailHint !== currentPreviewMedia && (
                                                <img
                                                    src={currentThumbnailHint}
                                                    alt=""
                                                    aria-hidden
                                                    className="w-full h-auto absolute inset-0"
                                                />
                                            )}
                                            <img
                                                src={currentPreviewMedia}
                                                alt="Post"
                                                className="w-full h-auto relative"
                                            />
                                        </div>
                                    ) : (
                                        <div className="aspect-square w-full flex items-center justify-center">
                                            <ImageIcon className="w-8 h-8 text-muted-foreground" />
                                        </div>
                                    )}
                                    <div className="absolute top-2 left-2 rounded-full bg-black/70 px-2 py-1 text-white">
                                        {post.content_type === "carousel" ? (
                                            <LayoutPanelTop className="w-3.5 h-3.5" />
                                        ) : isCurrentVideo ? (
                                            <VideoIcon className="w-3.5 h-3.5" />
                                        ) : (
                                            <ImageIcon className="w-3.5 h-3.5" />
                                        )}
                                    </div>

                                    {/* Version indicator / Carousel slide counter badge */}
                                    {post.content_type === "carousel" ? (
                                        carouselSlides.length > 0 && (
                                            <div className="absolute top-2 right-2 bg-black/60 text-white text-xs px-2 py-1 rounded-full">
                                                {t("Slide {n} of {total}")
                                                    .replace("{n}", String(currentSlideIndex + 1))
                                                    .replace("{total}", String(carouselSlides.length))}
                                            </div>
                                        )
                                    ) : (
                                        totalVersions > 1 && (
                                            <div className="absolute top-2 right-2 bg-black/60 text-white text-xs px-2 py-1 rounded-full">
                                                {currentVersionLabel}
                                            </div>
                                        )
                                    )}
                                </div>

                                {/* Carousel slide navigation (GLRY-03) */}
                                {post.content_type === "carousel" && carouselSlides.length > 0 && (
                                    <div className="mt-3 flex items-center justify-between gap-2" data-testid="carousel-slide-nav">
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            onClick={() => setCurrentSlideIndex((i) => Math.max(0, i - 1))}
                                            disabled={currentSlideIndex === 0}
                                            data-testid="button-slide-prev"
                                        >
                                            <ChevronLeft className="w-4 h-4 mr-1" />
                                            {t("Previous")}
                                        </Button>
                                        <span className="text-sm text-muted-foreground" data-testid="text-slide-counter">
                                            {currentSlideIndex + 1} / {carouselSlides.length}
                                        </span>
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            onClick={() => setCurrentSlideIndex((i) => Math.min(carouselSlides.length - 1, i + 1))}
                                            disabled={currentSlideIndex === carouselSlides.length - 1}
                                            data-testid="button-slide-next"
                                        >
                                            {t("Next")}
                                            <ChevronRight className="w-4 h-4 ml-1" />
                                        </Button>
                                    </div>
                                )}

                                {/* Version navigation (non-carousel only) */}
                                {post.content_type !== "carousel" && totalVersions > 1 && (
                                    <div className="mt-3 flex items-center justify-between gap-2">
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            onClick={handlePreviousVersion}
                                            disabled={currentVersionIndex === 0}
                                        >
                                            <ChevronLeft className="w-4 h-4" />
                                        </Button>
                                        <div className="flex items-center gap-2">
                                            <span className="text-xs text-muted-foreground">
                                                {currentVersionIndex + 1} / {totalVersions}
                                            </span>
                                            <TooltipProvider delayDuration={0}>
                                                <Tooltip>
                                                    <TooltipTrigger asChild>
                                                        <Button
                                                            variant="ghost"
                                                            size="icon"
                                                            className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                                            onClick={() => setPendingDeleteVersionIndex(currentVersionIndex)}
                                                            disabled={isDeletingVersion}
                                                            data-testid="button-delete-version"
                                                        >
                                                            <Trash2 className="w-3.5 h-3.5" />
                                                        </Button>
                                                    </TooltipTrigger>
                                                    <TooltipContent side="top">
                                                        <p>{isShowingOriginal ? t("Delete original") : t("Delete this version")}</p>
                                                    </TooltipContent>
                                                </Tooltip>
                                            </TooltipProvider>
                                        </div>
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            onClick={handleNextVersion}
                                            disabled={currentVersionIndex === versions.length}
                                        >
                                            <ChevronRight className="w-4 h-4" />
                                        </Button>
                                    </div>
                                )}

                                {/* Download button */}
                                <Button
                                    className="w-full bg-violet-600 hover:bg-violet-700 text-white mt-4"
                                    onClick={async () => {
                                        const mediaUrl = post.content_type === "carousel"
                                            ? (carouselSlides[currentSlideIndex]?.image_url || post.image_url)
                                            : currentOriginalMedia;
                                        if (mediaUrl) {
                                            try {
                                                const response = await fetch(mediaUrl);
                                                const blob = await response.blob();
                                                const url = window.URL.createObjectURL(blob);
                                                const link = document.createElement("a");
                                                link.href = url;
                                                link.download = mediaUrl.split("/").pop() || (isCurrentVideo ? "video.mp4" : "image.png");
                                                document.body.appendChild(link);
                                                link.click();
                                                document.body.removeChild(link);
                                                window.URL.revokeObjectURL(url);
                                            } catch (error) {
                                                console.error("Download failed:", error);
                                            }
                                        }
                                    }}
                                    data-testid="button-download-selected"
                                >
                                    <Download className="w-4 h-4 mr-2" />
                                    {t("Download")}
                                </Button>

                                <div className="mt-3 grid grid-cols-2 gap-2">
                                    <Button
                                        variant="outline"
                                        className="w-full"
                                        onClick={handleQuickRemake}
                                        disabled={!aiPromptUsed || isQuickRemaking || (post.content_type === "carousel" && carouselSlides.length === 0)}
                                        data-testid="button-quick-remake"
                                    >
                                        {isQuickRemaking ? (
                                            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                                        ) : (
                                            <RotateCcw className="w-4 h-4 mr-2" />
                                        )}
                                        {t("Quick Remake")}
                                    </Button>
                                    <Button
                                        variant="outline"
                                        className="w-full"
                                        onClick={() => {
                                            if (post.content_type === "carousel" && currentSlideIndex === 0) {
                                                toast({
                                                    title: t("Editing slide 1"),
                                                    description: t("Slide 1 sets the visual style for the rest of the carousel. Edits may cause visual drift in other slides."),
                                                });
                                            }
                                            setIsEditDialogOpen(true);
                                        }}
                                        disabled={post.content_type === "carousel" && carouselSlides.length === 0}
                                        data-testid="button-open-edit-dialog"
                                    >
                                        <Edit3 className="w-4 h-4 mr-2" />
                                        {isCurrentVideo ? t("Edit Video") : t("Edit Image")}
                                    </Button>
                                </div>
                                <Button
                                    variant="outline"
                                    className="w-full mt-3"
                                    onClick={() => setIsPublishDialogOpen(true)}
                                    data-testid="button-open-social-publish"
                                >
                                    <Share2 className="w-4 h-4 mr-2" />
                                    {t("Publish")}
                                </Button>
                                {/* Phase 26 (POL-09): thumbs-up/down feedback — one overwritable vote per post. */}
                                <div className="flex gap-2 mt-3">
                                    <Button
                                        variant={feedback === "up" ? "default" : "outline"}
                                        className="flex-1"
                                        onClick={() => handleSetFeedback("up")}
                                        disabled={isFeedbackSaving}
                                        data-testid="button-post-feedback-up"
                                    >
                                        <ThumbsUp className="w-4 h-4 mr-2" />
                                        {t("Helpful")}
                                    </Button>
                                    <Button
                                        variant={feedback === "down" ? "default" : "outline"}
                                        className="flex-1"
                                        onClick={() => handleSetFeedback("down")}
                                        disabled={isFeedbackSaving}
                                        data-testid="button-post-feedback-down"
                                    >
                                        <ThumbsDown className="w-4 h-4 mr-2" />
                                        {t("Not helpful")}
                                    </Button>
                                </div>
                                {/* Expiration date + countdown with hover tooltip explaining the trash lifecycle.
                                    Fallback to created_at + 30d when expires_at is null (pre-migration posts). */}
                                {(() => {
                                    const effectiveExpiresAt =
                                        post.expires_at ??
                                        (post.created_at
                                            ? new Date(new Date(post.created_at).getTime() + 30 * 24 * 60 * 60 * 1000).toISOString()
                                            : null);
                                    if (!effectiveExpiresAt) return null;
                                    const localeMap = { en: "en-US", pt: "pt-BR", es: "es-ES" } as const;
                                    const locale = localeMap[language as keyof typeof localeMap] ?? "en-US";
                                    const dateLabel = new Date(effectiveExpiresAt).toLocaleDateString(locale, {
                                        year: "numeric",
                                        month: "short",
                                        day: "numeric",
                                    });
                                    return (
                                        <div className="mt-4 flex flex-col items-start gap-1">
                                            <TooltipProvider delayDuration={200}>
                                                <Tooltip>
                                                    <TooltipTrigger asChild>
                                                        <div className="inline-flex flex-col items-start cursor-help gap-0.5" data-testid="post-viewer-expiration-timer">
                                                            <span className="text-xs text-muted-foreground">
                                                                {t("Will be deleted on")} <span className="font-medium text-foreground">{dateLabel}</span>
                                                            </span>
                                                            <ExpirationTimer expiresAt={effectiveExpiresAt} />
                                                        </div>
                                                    </TooltipTrigger>
                                                    <TooltipContent side="top" align="start" className="max-w-xs">
                                                        <p className="text-xs leading-relaxed">
                                                            {t("This post will be moved to the Trash when it expires. Trashed posts are permanently deleted after another 30 days. You can restore it from the Trash before that.")}
                                                        </p>
                                                    </TooltipContent>
                                                </Tooltip>
                                            </TooltipProvider>
                                        </div>
                                    );
                                })()}
                            </div>

                            <div className="w-full md:w-1/2 flex flex-col h-full">
                                <div className="flex items-center justify-between min-h-[28px] mb-3 pr-12">
                                    <h3 className="font-semibold text-lg text-foreground leading-none">{t("Caption")}</h3>
                                    <div className="flex items-center gap-2">
                                        <TooltipProvider delayDuration={0}>
                                            <Tooltip>
                                                <TooltipTrigger asChild>
                                                    <button
                                                        onClick={handleRemakeCaption}
                                                        disabled={isCaptionRemaking}
                                                        className="h-7 w-7 p-0 bg-transparent hover:bg-transparent disabled:opacity-50"
                                                        data-testid="button-remake-caption"
                                                    >
                                                        <RefreshCw className="w-3.5 h-3.5" />
                                                    </button>
                                                </TooltipTrigger>
                                                <TooltipContent side="left">
                                                    <p>{t("Remake caption")}</p>
                                                </TooltipContent>
                                            </Tooltip>
                                        </TooltipProvider>
                                        <TooltipProvider delayDuration={0}>
                                            <Tooltip>
                                                <TooltipTrigger asChild>
                                                    <button
                                                        onClick={handleCopyCaption}
                                                        disabled={!(liveCaption || post.caption)}
                                                        className="h-7 w-7 p-0 bg-transparent hover:bg-transparent disabled:opacity-50"
                                                        data-testid="button-copy-caption"
                                                    >
                                                        <Copy className="w-3.5 h-3.5" />
                                                    </button>
                                                </TooltipTrigger>
                                                <TooltipContent side="left">
                                                    <p>{t("Copy the content")}</p>
                                                </TooltipContent>
                                            </Tooltip>
                                        </TooltipProvider>
                                    </div>
                                </div>
                                {captionRemakeProgress > 0 && (
                                    <div className="mb-2 h-0.5 w-full rounded-full bg-border/40 overflow-hidden">
                                        <div
                                            className="h-full bg-primary transition-[width] duration-200 ease-out"
                                            style={{ width: `${captionRemakeProgress}%` }}
                                        />
                                    </div>
                                )}
                                <div className="flex-1 min-h-0">
                                    {(liveCaption?.trim() || post.caption?.trim()) && (
                                        <div className="rounded-lg border bg-muted/40 p-4 h-full overflow-y-auto">
                                            <div className="text-sm leading-7 whitespace-pre-line break-words">
                                                {liveCaption ? liveCaption.trim() : post.caption!.trim()}
                                            </div>
                                        </div>
                                    )}
                                </div>

                            </div>
                        </div>
                    </div>
                    {isQuickRemaking && (
                        <div className="absolute inset-0 z-50 bg-background/95 backdrop-blur-sm flex items-center justify-center p-6">
                            <QuickRemakeGeneratingState
                                progress={quickRemakeProgress}
                                message={quickRemakeMessage}
                            />
                        </div>
                    )}
                </DialogContent>
            </Dialog>

            <PostEditDialog
                open={isEditDialogOpen}
                postId={post.id}
                contentType={
                    post.content_type === "carousel"
                        ? "carousel-slide"
                        : isCurrentVideo ? "video" : "image"
                }
                slideId={
                    post.content_type === "carousel"
                        ? (carouselSlides[currentSlideIndex]?.id ?? null)
                        : null
                }
                slideIndex={
                    post.content_type === "carousel" ? currentSlideIndex : undefined
                }
                generationParams={generationParams}
                onOpenChange={setIsEditDialogOpen}
                onGenerated={async ({ version_number, image_url, slide_id, thumbnail_url }) => {
                    if (post.content_type === "carousel" && slide_id) {
                        // Splice the edited slide locally — no full reload (RESEARCH.md Pitfall 7)
                        setCarouselSlides((prev) =>
                            prev.map((s, i) =>
                                i === currentSlideIndex
                                    ? { ...s, image_url, thumbnail_url: thumbnail_url ?? s.thumbnail_url }
                                    : s
                            )
                        );
                        window.dispatchEvent(new CustomEvent("post:version-created", { detail: { post_id: post.id } }));
                        toast({
                            title: t("Slide updated"),
                            description: t("Slide {n} edited.").replace("{n}", String(currentSlideIndex + 1)),
                        });
                        return;
                    }

                    // Existing image/video path
                    await loadVersions();
                    setCurrentVersionIndex(version_number);
                    window.dispatchEvent(new CustomEvent("post:version-created", { detail: { postId: post.id } }));
                }}
            />

            <SocialPublishDialog
                open={isPublishDialogOpen}
                onOpenChange={setIsPublishDialogOpen}
                post={{
                    id: post.id,
                    caption: liveCaption ?? post.caption,
                    content_type: post.content_type,
                    slide_count: post.slide_count,
                }}
            />

            <AlertDialog open={pendingDeleteVersionIndex !== null} onOpenChange={(open) => !open && !isDeletingVersion && setPendingDeleteVersionIndex(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {pendingDeleteVersionIndex === 0
                                ? t("Delete original?")
                                : `${t("Delete version?")} (v${pendingDeleteVersionIndex})`}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {pendingDeleteVersionIndex === 0
                                ? t("The original will be replaced by the next version.")
                                : t("This version will be permanently deleted.")}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={isDeletingVersion}>{t("Cancel")}</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={(e) => {
                                e.preventDefault();
                                void handleDeleteVersion();
                            }}
                            disabled={isDeletingVersion}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            data-testid="button-confirm-delete-version"
                        >
                            {isDeletingVersion ? t("Deleting...") : t("Delete")}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    );
}
