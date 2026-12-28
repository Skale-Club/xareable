import { dateLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { Progress } from "@/components/ui/progress";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { IconAction } from "@/components/ui/icon-action";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { useState, useEffect, useRef } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import {
  Download, Copy, Edit3, ChevronLeft, ChevronRight, ImageIcon, RotateCcw, RefreshCw, Trash2, ThumbsUp, ThumbsDown, Share2,
} from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { usePostViewer } from "@/lib/post-viewer";
import { supabase } from "@/lib/supabase";
import type { PostVersion, PostSlide, GenerationParams } from "@shared/schema";
import { PostEditDialog } from "@/components/post-edit-dialog";
import { SocialPublishDialog } from "@/components/social-publish-dialog";
import { isVideoUrl } from "@/lib/media";
import { apiRequest } from "@/lib/queryClient";
import { fetchSSE } from "@/lib/sse-fetch";
import { buildQuickRemakeRequest, buildCarouselSlideQuickRemakeRequest } from "@/lib/quick-remake";
import { QuickRemakeGeneratingState } from "@/components/quick-remake-generating-state";

export function PostViewerDialog() {
    const { viewingPost, openViewer, updateViewingPost, closeViewer } = usePostViewer();
    const { toast } = useToast();
    const { language, t } = useTranslation();

    const [versions, setVersions] = useState<PostVersion[]>([]);
    const [currentVersionIndex, setCurrentVersionIndex] = useState(0);
    const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
    const [isPublishDialogOpen, setIsPublishDialogOpen] = useState(false);
    const [loadingVersions, setLoadingVersions] = useState(true);
    const [versionsFailed, setVersionsFailed] = useState(false);
    const [loadingDetails, setLoadingDetails] = useState(true);
    const [detailsFailed, setDetailsFailed] = useState(false);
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
    const active = useRef(true);
    useEffect(() => {
        active.current = true;
        return () => { active.current = false; };
    }, []);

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

    async function loadVersions(preferredNumber?: number) {
        if (!viewingPost) return;

        setLoadingVersions(true);
        const sb = supabase();
        const { data, error } = await sb
            .from("post_versions")
            .select("*")
            .eq("post_id", viewingPost.id)
            .order("version_number", { ascending: true });

        const index = preferredNumber === undefined ? data?.length : (data?.findIndex(v => v.version_number === preferredNumber) ?? -1) + 1;
        setVersionsFailed(!!error || (preferredNumber !== undefined && !index));
        if (!error) {
            setVersions(data || []);
            setCurrentVersionIndex(index ?? 0);
        }
        setLoadingVersions(false);
    }

    async function loadPostPrompt() {
        if (!viewingPost?.id) return;
        const postId = viewingPost.id;
        setLoadingDetails(true);
        const sb = supabase();
        const { data, error } = await sb
            .from("posts")
            .select("ai_prompt_used, generation_params, feedback, caption")
            .eq("id", postId)
            .single();

        setLoadingDetails(false);
        setDetailsFailed(!!error || !data);
        if (!data) return;
        setLiveCaption(data.caption ?? null);
        setAiPromptUsed(data.ai_prompt_used || null);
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
            if (error || !data?.length) throw error ?? new Error("Missing slides");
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
    const contentLanguage = generationParams?.content_language ?? language;
    const busy = loadingVersions || versionsFailed || loadingDetails || detailsFailed || isDeletingVersion ||
        isCaptionRemaking || isQuickRemaking || (post.content_type === "carousel" && !carouselSlides.length);

    function syncCaption(caption?: string) {
        if (caption === undefined) return;
        setLiveCaption(caption);
        updateViewingPost({ caption });
        window.dispatchEvent(new CustomEvent("post:caption-updated", { detail: { postId: post.id, caption } }));
    }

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
        : `v${selectedVersion?.version_number}`;

    const totalVersions = versions.length + 1; // +1 for original
    const locale = dateLocale(language);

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
        setIsCaptionRemaking(true);
        setCaptionRemakeProgress(8);
        const progressInterval = setInterval(() => {
            setCaptionRemakeProgress((value) => (value < 90 ? value + 6 : value));
        }, 180);
        try {
            const response = await apiRequest("POST", `/api/posts/${post.id}/remake-caption`, {
                content_language: contentLanguage,
                version_number: selectedVersion?.version_number,
                version_id: selectedVersion?.id,
            });
            const payload = await response.json() as { caption?: string };
            if (payload.caption) {
                setCaptionRemakeProgress(100);
                syncCaption(payload.caption);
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
                contentLanguage,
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
                        onComplete: (data) => {
                            if (!data.image_url) throw new Error("Check your gallery before retrying.");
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
                    }
                );
            } catch (err: any) {
                toast({ title: t("Quick remake failed"), description: t(String(err?.message || err)), variant: "destructive" });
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
                    contentLanguage,
                    versionId: selectedVersion?.id ?? null,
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

            if (!resultData?.image_url || !resultData.version_number) throw new Error("Check your gallery before retrying.");

            syncCaption(resultData.caption);
            await loadVersions(resultData.version_number);
            window.dispatchEvent(new CustomEvent("post:version-created", { detail: { postId: post.id } }));
            toast({ title: resultData.recovered ? t("Saved. Check the caption and usage before trying again.") : t("Quick remake complete") });
        } catch (error: any) {
            const message = String(error?.message || "");
            toast({
                title: t("Quick remake failed"),
                description: message ? t(message) : t("Could not regenerate this image."),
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
            await apiRequest("DELETE", `/api/posts/${post.id}/versions/${versionNum}`, {
                version_id: selectedVersion?.id, source_url: currentOriginalMedia,
            });
            setPendingDeleteVersionIndex(null);

            // Refetch the post from DB to get the latest state (handles original promotion too)
            const sb = supabase();
            const { data: freshPost } = await sb
                .from("posts")
                .select("id, user_id, image_url, thumbnail_url, content_type, caption, ai_prompt_used, generation_params, status, created_at, expires_at")
                .eq("id", post.id)
                .single();

            if (active.current) {
                if (freshPost) {
                    updateViewingPost(freshPost);
                    await loadVersions();
                } else closeViewer();
            }

            // Notify dashboard to refresh
            window.dispatchEvent(new CustomEvent("post:version-deleted", { detail: { postId: post.id } }));
            toast({ title: t("Version deleted") });
        } catch (error: any) {
            toast({
                title: t("Delete failed"),
                description: t(String(error?.message || "Could not delete this version.").replace(/^\d+: /, "")),
                variant: "destructive",
            });
        } finally {
            setIsDeletingVersion(false);
        }
    }

    const isCarousel = post.content_type === "carousel";
    const slide = carouselSlides[currentSlideIndex];
    const loadingMedia = isCarousel ? loadingSlides : loadingVersions;
    const mediaUrl = isCarousel ? slide?.image_url || post.image_url : currentPreviewMedia;
    const caption = (liveCaption ?? post.caption ?? "").trim();
    // Posts made before expiry dates were stored count 30 days from creation.
    const expiresAt = post.expires_at ??
        (post.created_at ? new Date(new Date(post.created_at).getTime() + 30 * 24 * 60 * 60 * 1000).toISOString() : null);

    async function handleDownload() {
        const url = isCarousel ? slide?.image_url || post.image_url : currentOriginalMedia;
        if (!url) return;
        try {
            const response = await fetch(url);
            if (!response.ok) throw new Error("Download failed");
            const blob = await response.blob();
            if (!blob.size || !/^(image|video)\//.test(blob.type)) throw new Error("Invalid media");
            const objectUrl = window.URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = objectUrl;
            link.download = new URL(url, location.href).pathname.split("/").pop() || (isCurrentVideo ? "video.mp4" : "image.png");
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            window.setTimeout(() => window.URL.revokeObjectURL(objectUrl), 30_000);
        } catch (error) {
            console.error("Download failed:", error);
            toast({ title: t("Download failed"), variant: "destructive" });
        }
    }

    return (
        <>
            <Dialog open={!!viewingPost} onOpenChange={(open) => { if (!open && !isQuickRemaking && !isCaptionRemaking && !isDeletingVersion) closeViewer(); }}>
                <DialogContent
                    className="block max-w-5xl overflow-y-auto p-0 sm:p-0 md:grid md:h-[min(44rem,88dvh)] md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] md:gap-0 md:overflow-hidden"
                    aria-describedby={undefined}
                    data-testid="dialog-post-viewer"
                    onKeyDown={(e) => {
                        if (busy || isEditDialogOpen || isPublishDialogOpen || pendingDeleteVersionIndex !== null ||
                            e.altKey || e.ctrlKey || e.metaKey || (e.target as Element).closest("input, textarea, [contenteditable]")) return;
                        if (!isCarousel) {
                            if (e.key === "ArrowLeft") handlePreviousVersion();
                            if (e.key === "ArrowRight") handleNextVersion();
                            return;
                        }
                        if (e.key === "ArrowLeft") {
                            e.preventDefault();
                            setCurrentSlideIndex((i) => Math.max(0, i - 1));
                        } else if (e.key === "ArrowRight") {
                            e.preventDefault();
                            setCurrentSlideIndex((i) => Math.min(carouselSlides.length - 1, i + 1));
                        }
                    }}
                >
                    <div className="flex min-h-64 min-w-0 flex-col bg-black/40 md:min-h-0">
                        <div className="relative flex min-h-0 flex-1 items-center justify-center p-4">
                            {loadingMedia ? <Spinner className="size-6 text-muted-foreground" />
                                : !isCarousel && isCurrentVideo && currentOriginalMedia ? (
                                    <video src={currentOriginalMedia} poster={currentPreviewMedia || undefined} controls autoPlay loop
                                        className="max-h-[55dvh] max-w-full rounded-lg md:max-h-full" />
                                ) : mediaUrl ? (
                                    <img
                                        src={mediaUrl}
                                        alt={isCarousel ? t("Slide {n} of {total}").replace("{n}", String(currentSlideIndex + 1)).replace("{total}", String(carouselSlides.length || 1)) : t("Post")}
                                        // The small version fills the frame while the full one loads.
                                        style={!isCarousel && currentThumbnailHint && currentThumbnailHint !== mediaUrl
                                            ? { background: `center / contain no-repeat url("${currentThumbnailHint}")` } : undefined}
                                        className="max-h-[55dvh] max-w-full rounded-lg object-contain md:max-h-full"
                                    />
                                ) : isCarousel ? <p className="text-sm text-muted-foreground">{t("No slides available.")}</p>
                                : <ImageIcon className="size-8 text-muted-foreground" />}
                            {!isCarousel && totalVersions > 1 && <Badge variant="overlay" className="absolute left-6 top-6">{currentVersionLabel}</Badge>}
                        </div>
                        {isCarousel && carouselSlides.length > 0 && (
                            <div className="flex items-center justify-center gap-2 p-3" data-testid="carousel-slide-nav">
                                <IconAction icon={ChevronLeft} label={t("Previous slide")} disabled={busy || currentSlideIndex === 0}
                                    onClick={() => setCurrentSlideIndex((i) => Math.max(0, i - 1))} data-testid="button-slide-prev" />
                                <span className="min-w-16 text-center text-sm tabular-nums text-muted-foreground" data-testid="text-slide-counter">
                                    {currentSlideIndex + 1} / {carouselSlides.length}
                                </span>
                                <IconAction icon={ChevronRight} label={t("Next slide")} disabled={busy || currentSlideIndex === carouselSlides.length - 1}
                                    onClick={() => setCurrentSlideIndex((i) => Math.min(carouselSlides.length - 1, i + 1))} data-testid="button-slide-next" />
                            </div>
                        )}
                        {!isCarousel && totalVersions > 1 && (
                            <div className="flex items-center justify-center gap-2 p-3">
                                <IconAction icon={ChevronLeft} label={t("Previous version")} onClick={handlePreviousVersion} disabled={busy || currentVersionIndex === 0} />
                                <span className="min-w-16 text-center text-sm tabular-nums text-muted-foreground">{currentVersionIndex + 1} / {totalVersions}</span>
                                <IconAction icon={ChevronRight} label={t("Next version")} onClick={handleNextVersion} disabled={busy || currentVersionIndex === versions.length} />
                                <IconAction icon={Trash2} label={isShowingOriginal ? t("Delete original") : t("Delete this version")} disabled={busy}
                                    onClick={() => setPendingDeleteVersionIndex(selectedVersion?.version_number ?? 0)} data-testid="button-delete-version" />
                            </div>
                        )}
                    </div>

                    <div className="flex min-w-0 flex-col gap-5 p-5 sm:p-6 md:min-h-0">
                        <div className="pr-8">
                            <DialogTitle>{t("Post Details")}</DialogTitle>
                            {(versionsFailed || detailsFailed || slidesFetchFailed) && <div role="alert">
                                {t("Could not load the full post.")}
                                <Button variant="outline" size="sm" onClick={() => {
                                    if (versionsFailed) void loadVersions();
                                    if (detailsFailed) void loadPostPrompt();
                                    if (slidesFetchFailed) void loadCarouselSlides();
                                }}>{t("Retry")}</Button>
                            </div>}
                            <p className="mt-1.5 text-sm text-muted-foreground">{formatDate(post.created_at)}</p>
                        </div>

                        <div className="flex min-h-0 flex-1 flex-col">
                            <div className="mb-1 flex min-h-8 items-center justify-between">
                                <h3 className="text-sm font-medium">{t("Caption")}</h3>
                                <div className="flex items-center">
                                    <IconAction icon={RefreshCw} label={t("Remake caption")} onClick={handleRemakeCaption} disabled={busy}
                                        className={cn(isCaptionRemaking && "[&_svg]:animate-spin")} data-testid="button-remake-caption" />
                                    <IconAction icon={Copy} label={t("Copy the content")} onClick={handleCopyCaption} disabled={!caption} data-testid="button-copy-caption" />
                                </div>
                            </div>
                            {captionRemakeProgress > 0 && <Progress value={captionRemakeProgress} className="mb-2 h-0.5" />}
                            <div className="min-h-24 flex-1 overflow-y-auto whitespace-pre-line break-words rounded-xl border bg-muted/40 p-4 text-sm leading-relaxed">
                                {caption || <span className="text-muted-foreground">{t("No caption")}</span>}
                            </div>
                        </div>

                        <div className="space-y-2">
                            <Button className="w-full" disabled={busy} onClick={() => {
                                if (isCarousel && (post.status === "draft" || (post.slide_count && post.slide_count > carouselSlides.length)) &&
                                    !window.confirm(t("This carousel is incomplete. Publish only the available slides?"))) return;
                                setIsPublishDialogOpen(true);
                            }} data-testid="button-open-social-publish">
                                <Share2 aria-hidden="true" />{t("Publish")}
                            </Button>
                            <div className="flex flex-wrap gap-2 [&>button]:flex-1 [&>button]:px-3">
                                <Button variant="outline" disabled={busy} onClick={() => void handleDownload()} data-testid="button-download-selected">
                                    <Download aria-hidden="true" />{t("Download")}
                                </Button>
                                <Button
                                    variant="outline"
                                    onClick={() => {
                                        if (isCarousel && currentSlideIndex === 0) {
                                            toast({
                                                title: t("Editing slide 1"),
                                                description: t("Slide 1 sets the visual style for the rest of the carousel. Edits may cause visual drift in other slides."),
                                            });
                                        }
                                        setIsEditDialogOpen(true);
                                    }}
                                    disabled={busy}
                                    data-testid="button-open-edit-dialog"
                                >
                                    <Edit3 aria-hidden="true" />{t("Edit")}
                                </Button>
                                <Button variant="outline" onClick={handleQuickRemake} title={t("Quick Remake")}
                                    disabled={!aiPromptUsed || busy}
                                    data-testid="button-quick-remake">
                                    {isQuickRemaking ? <Spinner /> : <RotateCcw aria-hidden="true" />}{t("Remake")}
                                </Button>
                            </div>
                        </div>

                        <div className="flex items-center justify-between gap-3 border-t border-card-border pt-4">
                            {expiresAt && (
                                <TooltipProvider delayDuration={200}>
                                    <Tooltip>
                                        <TooltipTrigger asChild>
                                            <p tabIndex={0} className="cursor-help rounded-sm text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="post-viewer-expiration-timer">
                                                {t("Will be deleted on")} {new Date(expiresAt).toLocaleDateString(language, { year: "numeric", month: "short", day: "numeric" })}
                                            </p>
                                        </TooltipTrigger>
                                        <TooltipContent side="top" align="start" className="max-w-xs text-xs leading-relaxed">
                                            {t("This post will be moved to the Trash when it expires. Trashed posts are permanently deleted after another 30 days. You can restore it from the Trash before that.")}
                                        </TooltipContent>
                                    </Tooltip>
                                </TooltipProvider>
                            )}
                            <div className="ml-auto flex shrink-0 gap-1">
                                <IconAction icon={ThumbsUp} label={t("Helpful")} variant={feedback === "up" ? "default" : "ghost"} aria-pressed={feedback === "up"}
                                    className={cn(feedback === "up" && "text-background hover:text-background")}
                                    onClick={() => handleSetFeedback("up")} disabled={isFeedbackSaving} data-testid="button-post-feedback-up" />
                                <IconAction icon={ThumbsDown} label={t("Not helpful")} variant={feedback === "down" ? "default" : "ghost"} aria-pressed={feedback === "down"}
                                    className={cn(feedback === "down" && "text-background hover:text-background")}
                                    onClick={() => handleSetFeedback("down")} disabled={isFeedbackSaving} data-testid="button-post-feedback-down" />
                            </div>
                        </div>
                    </div>
                    {isQuickRemaking && (
                        <div className="absolute inset-0 z-50 flex items-center justify-center bg-background/95 p-6 backdrop-blur-sm">
                            <QuickRemakeGeneratingState progress={quickRemakeProgress} message={quickRemakeMessage} />
                        </div>
                    )}
                </DialogContent>
            </Dialog>

            <PostEditDialog
                open={isEditDialogOpen}
                postId={post.id}
                versionId={selectedVersion?.id ?? null}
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
                onGenerated={async ({ version_number, image_url, slide_id, thumbnail_url, caption }) => {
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
                        return;
                    }

                    // Existing image/video path
                    syncCaption(caption);
                    await loadVersions(version_number);
                    window.dispatchEvent(new CustomEvent("post:version-created", { detail: { postId: post.id } }));
                }}
            />

            <SocialPublishDialog
                versionId={isCarousel ? null : selectedVersion?.id ?? null}
                expectedMedia={isCarousel ? carouselSlides.map(s => s.image_url) : currentOriginalMedia ? [currentOriginalMedia] : []}
                onSettings={closeViewer}
                open={isPublishDialogOpen}
                onOpenChange={setIsPublishDialogOpen}
                post={{
                    id: post.id,
                    caption: liveCaption ?? post.caption,
                    content_type: post.content_type,
                    slide_count: post.slide_count,
                }}
            />

            <ConfirmDialog open={pendingDeleteVersionIndex !== null} onClose={() => setPendingDeleteVersionIndex(null)}
                onConfirm={() => void handleDeleteVersion()} pending={isDeletingVersion} destructive confirmLabel={t("Delete")}
                title={pendingDeleteVersionIndex === 0 ? t("Delete original?") : `${t("Delete version?")} (v${pendingDeleteVersionIndex})`}
                description={pendingDeleteVersionIndex === 0 ? t("The original will be replaced by the next version.") : t("This version will be permanently deleted.")}
                testId="button-confirm-delete-version" />
        </>
    );
}
