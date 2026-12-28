import { dateLocale } from "@/lib/locale";
import { PostKindBadge } from "@/components/post-kind-badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Pager } from "@/components/ui/pager";
import { IconAction } from "@/components/ui/icon-action";
import { Badge } from "@/components/ui/badge";
import { PostTile, postGridClass } from "@/components/ui/post-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { Page, PageHeader } from "@/components/ui/page";
import { useState, useEffect, useRef } from "react";
import { useAuth } from "@/lib/auth";
import { usePostCreator } from "@/lib/post-creator";
import { usePostViewer } from "@/lib/post-viewer";
import { supabase } from "@/lib/supabase";
import { apiRequest } from "@/lib/queryClient";
import { fetchSSE } from "@/lib/sse-fetch";
import { buildCarouselSlideQuickRemakeRequest, buildQuickRemakeRequest } from "@/lib/quick-remake";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { Button } from "@/components/ui/button";
import { useMenuHidden } from "@/components/ui/sidebar";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ImageIcon, Trash2, Plus, RotateCcw } from "lucide-react";
import { PageLoader } from "@/components/page-loader";
import { ExpirationBadge } from "@/components/expiration-timer";
import type { PostGalleryItem } from "@shared/schema";
import { blobToBase64, createImagePreviewWebp, extractVideoThumbnailWebp, isVideoUrl } from "@/lib/media";
import { QuickRemakeGeneratingState } from "@/components/quick-remake-generating-state";

const POSTS_PER_PAGE = 12;
const MAX_BACKFILL_RETRIES = 2;

type GalleryPost = PostGalleryItem & {
  preview_source_url?: string | null;
  preview_version_number?: number | null;
  preview_version_id: string | null;
  original_thumbnail_url: string | null;
};

export default function PostsPage() {
  const { user } = useAuth();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const refresh = () => setRefreshTick(prev => prev + 1);
    window.addEventListener("online", refresh);
    return () => {
      mounted.current = false;
      window.removeEventListener("online", refresh);
    };
  }, []);
  const { openCreator, createdVersion } = usePostCreator();
  const { openViewer, viewingPost } = usePostViewer();
  const menuHidden = useMenuHidden();
  const { toast } = useToast();
  const { language, t } = useTranslation();
  const [posts, setPosts] = useState<GalleryPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [remakingPostId, setRemakingPostId] = useState<string | null>(null);
  const [quickRemakeProgress, setQuickRemakeProgress] = useState(0);
  const [quickRemakeMessage, setQuickRemakeMessage] = useState("");
  const [pendingQuickRemakePostId, setPendingQuickRemakePostId] = useState<string | null>(null);
  const [pendingDeletePostId, setPendingDeletePostId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [refreshTick, setRefreshTick] = useState(0);
  const [localVideoThumbUrls, setLocalVideoThumbUrls] = useState<Record<string, string>>({});
  const localVideoThumbUrlsRef = useRef<Record<string, string>>({});
  const thumbnailBackfillInFlight = useRef<Set<string>>(new Set());
  const thumbnailBackfillFailCount = useRef<Record<string, number>>({});

  const totalPages = Math.ceil(totalCount / POSTS_PER_PAGE);
  const isMissingColumnError = (error: any, column?: string) =>
    typeof error?.message === "string" &&
    error.message.toLowerCase().includes("column") &&
    error.message.toLowerCase().includes("does not exist") &&
    (!column || error.message.toLowerCase().includes(column.toLowerCase()));

  // ── Fetch posts + versions ──
  useEffect(() => {
    if (!user) {
      setPosts([]);
      setTotalCount(0);
      setLoading(false);
      return;
    }

    let isMounted = true;
    setLoadFailed(false);
    setLoading(true);
    const sb = supabase();

    (async () => {
      try {
        const from = (currentPage - 1) * POSTS_PER_PAGE;
        const to = from + POSTS_PER_PAGE - 1;

        const [{ count, error: countError }, postsQueryResult] = await Promise.all([
          sb
            .from("posts")
            .select("id", { count: "exact", head: true })
            .eq("user_id", user.id)
            .is("trashed_at", null),
          sb
            .from("posts")
            .select("id, created_at, image_url, thumbnail_url, content_type, slide_count, status, caption, ai_prompt_used, expires_at")
            .eq("user_id", user.id)
            .is("trashed_at", null)
            .order("created_at", { ascending: false })
            .range(from, to),
        ]);

        let postRows: any[] = postsQueryResult.data || [];
        let postsError = postsQueryResult.error;

        if (postsError && (isMissingColumnError(postsError, "slide_count") || isMissingColumnError(postsError, "status"))) {
          const fallback = await sb
            .from("posts")
            .select("id, created_at, image_url, thumbnail_url, content_type, caption, ai_prompt_used, expires_at")
            .eq("user_id", user.id)
            .is("trashed_at", null)
            .order("created_at", { ascending: false })
            .range(from, to);
          postRows = fallback.data || [];
          postsError = fallback.error as any;
        }

        if (postsError && isMissingColumnError(postsError, "expires_at")) {
          const fallback = await sb
            .from("posts")
            .select("id, created_at, image_url, thumbnail_url, content_type, caption, ai_prompt_used")
            .eq("user_id", user.id)
            .is("trashed_at", null)
            .order("created_at", { ascending: false })
            .range(from, to);
          postRows = fallback.data || [];
          postsError = fallback.error as any;
        }

        if (postsError && isMissingColumnError(postsError)) {
          const fallback = await sb
            .from("posts")
            .select("id, created_at, image_url, caption, ai_prompt_used")
            .eq("user_id", user.id)
            .is("trashed_at", null)
            .order("created_at", { ascending: false })
            .range(from, to);
          postRows = fallback.data || [];
          postsError = fallback.error as any;
        }

        if (countError) {
          throw countError;
        }

        if (postsError) {
          throw postsError;
        }

        const postIds = postRows.map((post) => post.id);
        let versionsByPost: Record<
          string,
          Array<{ id: string; image_url: string; thumbnail_url: string | null; version_number: number }>
        > = {};

        if (postIds.length > 0) {
          const { data: versionRows, error: versionsError } = await sb
            .from("post_versions")
            .select("id, post_id, image_url, thumbnail_url, version_number")
            .in("post_id", postIds);

          if (versionsError) throw versionsError;
          if (versionRows) {
            versionsByPost = versionRows.reduce((
              acc: Record<string, Array<{ id: string; image_url: string; thumbnail_url: string | null; version_number: number }>>,
              row,
            ) => {
              if (!row.post_id) return acc;
              if (!acc[row.post_id]) acc[row.post_id] = [];
              acc[row.post_id].push({
                id: row.id,
                image_url: row.image_url,
                thumbnail_url: row.thumbnail_url || null,
                version_number: row.version_number,
              });
              return acc;
            }, {});
          }
        }

        const galleryPosts: GalleryPost[] = postRows.map((post) => {
          const postVersions = versionsByPost[post.id] || [];
          const latestVersion = postVersions.reduce((latest, version) => {
            if (!latest || version.version_number > latest.version_number) {
              return version;
            }

            return latest;
          }, null as { id: string; image_url: string; thumbnail_url: string | null; version_number: number } | null);

          const isVideoPost = post.content_type === "video" || isVideoUrl(post.image_url);

          // Card preview: always show the latest version's image when available.
          // For videos: prefer thumbnail (since we can't render video inline in a grid).
          // For images: prefer the latest version's full image, fall back to thumbnails, then original.
          let cardPreviewUrl: string | null;
          if (isVideoPost) {
            cardPreviewUrl = (latestVersion ?? post).thumbnail_url || null;
          } else if (latestVersion) {
            cardPreviewUrl = latestVersion.thumbnail_url || latestVersion.image_url || post.thumbnail_url || post.image_url;
          } else {
            cardPreviewUrl = post.thumbnail_url || post.image_url;
          }

          const previewSourceUrl = isVideoPost
            ? latestVersion?.image_url || post.image_url || null
            : post.image_url || null;

          return {
            id: post.id,
            created_at: post.created_at,
            image_url: cardPreviewUrl,
            original_image_url: post.image_url,
            original_thumbnail_url: post.thumbnail_url ?? null,
            thumbnail_url: (latestVersion ?? post).thumbnail_url ?? null,
            preview_source_url: latestVersion?.image_url ?? previewSourceUrl,
            preview_version_number: latestVersion?.version_number ?? null,
            preview_version_id: latestVersion?.id ?? null,
            content_type: isVideoPost ? "video" : (post.content_type ?? "image"),
            slide_count: typeof post.slide_count === "number" ? post.slide_count : null,
            status: typeof post.status === "string" ? post.status : "generated",
            caption: post.caption,
            ai_prompt_used: post.ai_prompt_used,
            version_count: postVersions.length,
            expires_at: post.expires_at || null,
            trashed_at: post.trashed_at || null,
          };
        });

        if (!isMounted) return;

        const lastPage = Math.max(1, Math.ceil((count || 0) / POSTS_PER_PAGE));
        if (currentPage > lastPage) {
          setCurrentPage(lastPage);
          return;
        }
        setTotalCount(count || 0);
        setPosts(galleryPosts);
      } catch (error) {
        if (!isMounted) return;

        console.error("Failed to load posts:", error);
        setLoadFailed(true);
        toast({
          title: t("Failed to load posts"),
          description: t("Please try refreshing the page."),
          variant: "destructive",
        });
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    })();

    return () => {
      isMounted = false;
    };
  }, [user, createdVersion, currentPage, refreshTick]);

  useEffect(() => {
    localVideoThumbUrlsRef.current = localVideoThumbUrls;
  }, [localVideoThumbUrls]);

  useEffect(() => {
    function handleCaptionUpdated(event: Event) {
      const customEvent = event as CustomEvent<{ postId?: string; caption?: string | null }>;
      const postId = customEvent.detail?.postId;
      if (!postId) return;
      setPosts((current) =>
        current.map((post) =>
          post.id === postId
            ? { ...post, caption: customEvent.detail?.caption ?? post.caption }
            : post,
        ),
      );
    }

    function handleVersionChanged() {
      setRefreshTick((v) => v + 1);
    }

    window.addEventListener("post:caption-updated", handleCaptionUpdated as EventListener);
    window.addEventListener("post:version-deleted", handleVersionChanged);
    window.addEventListener("post:version-created", handleVersionChanged);
    return () => {
      window.removeEventListener("post:caption-updated", handleCaptionUpdated as EventListener);
      window.removeEventListener("post:version-deleted", handleVersionChanged);
      window.removeEventListener("post:version-created", handleVersionChanged);
    };
  }, []);

  useEffect(() => {
    return () => {
      for (const url of Object.values(localVideoThumbUrlsRef.current)) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  // ── Thumbnail backfill (with retry limit to prevent infinite loops) ──
  useEffect(() => {
    let cancelled = false;

    const missingPreviews = posts.filter((post) => {
      if (post.thumbnail_url) return false;
      // Skip if max retries exceeded
      if ((thumbnailBackfillFailCount.current[post.id] || 0) >= MAX_BACKFILL_RETRIES) return false;
      if (post.content_type === "video") {
        return !!post.preview_source_url;
      }
      return !!post.original_image_url;
    });

    if (missingPreviews.length === 0) return;

    void (async () => {
      for (const post of missingPreviews) {
        if (cancelled) break;
        if (thumbnailBackfillInFlight.current.has(post.id)) continue;

        thumbnailBackfillInFlight.current.add(post.id);
        try {
          const sourceUrl = post.preview_source_url;
          if (!sourceUrl) continue;

          const previewBlob = post.content_type === "video"
            ? await extractVideoThumbnailWebp(sourceUrl)
            : await createImagePreviewWebp(sourceUrl);

          if (cancelled) break;
          if (post.content_type === "video") {
            const localUrl = URL.createObjectURL(previewBlob);
            setLocalVideoThumbUrls((current) => {
              const previous = current[post.id];
              if (previous) URL.revokeObjectURL(previous);
              return { ...current, [post.id]: localUrl };
            });
          }

          const base64 = await blobToBase64(previewBlob);
          if (cancelled) break;
          const response = await apiRequest("POST", `/api/posts/${post.id}/thumbnail`, {
            file: base64,
            contentType: "image/webp",
            source_url: sourceUrl,
            ...(post.preview_version_number
              ? { version_number: post.preview_version_number, version_id: post.preview_version_id }
              : {}),
          });
          const payload = await response.json() as { thumbnail_url?: string };
          if (!cancelled && payload.thumbnail_url) {
            setPosts((current) =>
              current.map((item) =>
                item.id === post.id
                  ? {
                    ...item,
                    thumbnail_url: payload.thumbnail_url || null,
                    image_url:
                      item.content_type === "video"
                        ? (payload.thumbnail_url || item.image_url)
                        : (item.version_count > 0 ? item.image_url : (payload.thumbnail_url || item.image_url)),
                  }
                  : item,
              ),
            );

            if (post.content_type === "video") {
              setLocalVideoThumbUrls((current) => {
                const previous = current[post.id];
                if (previous) URL.revokeObjectURL(previous);
                const next = { ...current };
                delete next[post.id];
                return next;
              });
            }
          }
        } catch (error) {
          console.warn("Preview backfill failed:", error);
          thumbnailBackfillFailCount.current[post.id] =
            (thumbnailBackfillFailCount.current[post.id] || 0) + 1;
        } finally {
          thumbnailBackfillInFlight.current.delete(post.id);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [posts]);

  // ── Delete post via API (cleans up storage files server-side) ──
  async function handleDelete(postId: string) {
    setIsDeleting(true);
    try {
      await apiRequest("DELETE", `/api/posts/${postId}`);
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      setTotalCount((prev) => Math.max(0, prev - 1));
      if (posts.length === 1 && currentPage > 1) setCurrentPage(currentPage - 1);
      else setRefreshTick(value => value + 1);
      setPendingDeletePostId(null);
    } catch (error) {
      console.error("Delete failed:", error);
      toast({
        title: t("Delete failed"),
        description: t("Could not delete this post."),
        variant: "destructive",
      });
    } finally {
      setIsDeleting(false);
    }
  }

  async function handleConfirmDelete() {
    if (!pendingDeletePostId || isDeleting) return;
    await handleDelete(pendingDeletePostId);
  }

  async function handleQuickRemake(postId: string) {
    if (remakingPostId) return;

    const sb = supabase();
    const targetPost = posts.find((item) => item.id === postId);
    if (!targetPost) return;
    const isVideoPost = targetPost?.content_type === "video";
    setRemakingPostId(postId);
    setQuickRemakeProgress(0);
    setQuickRemakeMessage(t("Creating a new variation..."));

    try {
      const { data, error } = await sb
        .from("posts")
        .select("ai_prompt_used, generation_params")
        .eq("id", postId)
        .single();

      if (error) {
        throw error;
      }

      const aiPromptUsed = data?.ai_prompt_used as string | null;
      if (!aiPromptUsed) {
        throw new Error(t("This post has no saved generation prompt."));
      }

      const carousel = targetPost.content_type === "carousel";
      const params = { postId, aiPromptUsed, contentLanguage: data.generation_params?.content_language ?? language };
      const slide = carousel ? await sb.from("post_slides").select("id").eq("post_id", postId)
        .order("slide_number").limit(1).single() : null;
      if (carousel && !slide?.data) throw new Error(t("Could not load slides"));
      const payload: {
        recovered?: boolean;
        caption?: string;
        version_number?: number;
        image_url?: string;
        thumbnail_url?: string | null;
      } = {};
      await fetchSSE(carousel ? "/api/carousel/slide/edit" : "/api/edit-post",
        carousel ? buildCarouselSlideQuickRemakeRequest({ ...params, slideId: slide!.data!.id })
          : buildQuickRemakeRequest({ ...params, versionId: targetPost.preview_version_id, mediaType: isVideoPost ? "video" : "image", generationParams: data.generation_params }), {
          onProgress: ({ progress, message }) => { setQuickRemakeProgress(progress); setQuickRemakeMessage(t(message)); },
          onComplete: result => Object.assign(payload, result),
        });
      if (!payload.image_url) throw new Error(t("Check your gallery before retrying."));

      if (!mounted.current) return;
      if (payload.recovered) toast({ title: t("Saved. Check the caption and usage before trying again.") });
      setQuickRemakeProgress(100);
      setQuickRemakeMessage(t("Done!"));
      const selectedPost = posts.find((item) => item.id === postId);
      if (selectedPost) {
        openViewer({
          id: selectedPost.id,
          user_id: user?.id || "",
          image_url: selectedPost.original_image_url,
          thumbnail_url: selectedPost.original_thumbnail_url,
          content_type: selectedPost.content_type,
          slide_count: selectedPost.slide_count ?? null,
          idempotency_key: null,
          caption: payload.caption ?? selectedPost.caption,
          ai_prompt_used: aiPromptUsed,
          base_image_url: null,
          typography_meta: null,
          generation_params: data.generation_params,
          status: selectedPost.status ?? "generated",
          created_at: selectedPost.created_at,
          expires_at: selectedPost.expires_at,
          trashed_at: null,
          feedback: null,
        });
      }
      setRefreshTick((value) => value + 1);
    } catch (error) {
      console.error("Quick remake failed:", error);
      const message =
        error instanceof Error && error.message
          ? error.message
          : t("Could not remake this post right now.");
      toast({
        title: t("Quick Remake failed"),
        description: t(message),
        variant: "destructive",
      });
    } finally {
      setRemakingPostId(null);
    }
  }

  async function handleConfirmQuickRemake() {
    if (!pendingQuickRemakePostId || remakingPostId) return;
    const targetPostId = pendingQuickRemakePostId;
    setPendingQuickRemakePostId(null);
    await handleQuickRemake(targetPostId);
  }

  function formatDate(dateStr: string) {
    const locale = dateLocale(language);

    return new Date(dateStr).toLocaleDateString(locale, {
      month: "short",
      day: "numeric",
      year: new Date(dateStr).getFullYear() === new Date().getFullYear() ? undefined : "numeric",
    });
  }

  const coverUrl = (post: GalleryPost) =>
    (post.content_type === "video" && (post.thumbnail_url || localVideoThumbUrls[post.id])) || post.image_url || undefined;

  return (
    <Page testId="posts-page">
      <PageHeader title={t("Posts")} titleTestId="text-posts-title" actions={menuHidden && (
        <Button variant="brand" onClick={() => openCreator()} data-testid="button-create-post">
          <Plus aria-hidden="true" />
          {t("New Post")}
        </Button>
      )} />

      {loading && <PageLoader fullscreen={false} />}

      {loadFailed && <EmptyState compact icon={ImageIcon} title={t("Could not load posts.")}
        action={<Button variant="outline" onClick={() => setRefreshTick(v => v + 1)}>{t("Retry")}</Button>} />}
      {!loading && !loadFailed && totalCount === 0 && (
        <EmptyState icon={ImageIcon} title={t("Create your first post")} testId="posts-empty"
          description={t("Tell Xareable what you want to announce and it makes the image and the caption in your brand's style.")} />
      )}

      {!loading && !loadFailed && (
        <div className={postGridClass}>
          {posts.map((post, index) => (
            <PostTile
              key={post.id}
              testId={`card-post-${post.id}`}
              // The newest post leads the page at double size.
              featured={index === 0 && currentPage === 1 && posts.length > 2}
              imageUrl={coverUrl(post)}
              caption={post.caption}
              meta={formatDate(post.created_at)}
              stacked={post.content_type === "carousel"}
              selected={viewingPost?.id === post.id}
              openLabel={t("View post")}
              onOpen={() => openViewer({
                id: post.id,
                user_id: user?.id || "",
                image_url: post.original_image_url,
                thumbnail_url: post.original_thumbnail_url,
                content_type: post.content_type,
                slide_count: post.slide_count ?? null,
                idempotency_key: null,
                caption: post.caption,
                ai_prompt_used: post.ai_prompt_used || null,
                base_image_url: null,
                typography_meta: null,
                generation_params: null,
                status: post.status ?? "generated",
                created_at: post.created_at,
                expires_at: post.expires_at,
                trashed_at: null,
                feedback: null,
              })}
              status={post.status === "draft"
                ? <Badge variant="overlay" data-testid={`badge-draft-${post.id}`}>{t("Draft")}</Badge>
                : post.version_count > 0 && <Badge variant="overlay">V{post.version_count + 1}</Badge>}
              kind={<>
                <PostKindBadge type={post.content_type} slideCount={post.slide_count} testId={`badge-${post.content_type}-${post.id}`} />
                <ExpirationBadge expiresAt={post.expires_at} />
              </>}
              actions={<>
                <IconAction onHover icon={RotateCcw} label={t("Quick Remake")} disabled={remakingPostId === post.id}
                  onClick={() => setPendingQuickRemakePostId(post.id)} data-testid={`button-quick-remake-${post.id}`} />
                <IconAction onHover icon={Trash2} label={t("Delete")}
                  onClick={() => setPendingDeletePostId(post.id)} data-testid={`button-delete-${post.id}`} />
              </>}
            />
          ))}
        </div>
      )}

      {!loading && <Pager page={currentPage} totalPages={totalPages} onPage={setCurrentPage} total={`${totalCount} ${t("posts total")}`} />}

      <ConfirmDialog open={!!pendingDeletePostId} onClose={() => setPendingDeletePostId(null)} onConfirm={() => void handleConfirmDelete()}
        title={t("Delete post?")} description={t("Deleting here is permanent. Only expired posts move to Trash.")} confirmLabel={t("Delete Forever")}
        pending={isDeleting} destructive testId="button-confirm-delete-post" />

      <ConfirmDialog open={!!pendingQuickRemakePostId} onClose={() => setPendingQuickRemakePostId(null)} onConfirm={() => void handleConfirmQuickRemake()}
        title={t("Quick remake this post?")} description={posts.find(item => item.id === pendingQuickRemakePostId)?.content_type === "carousel"
          ? t("This will remake the first slide only.") : t("A new version will be generated and the current one will be kept.")}
        confirmLabel={t("Quick Remake")} pending={!!remakingPostId} testId="button-confirm-quick-remake" />

      <Dialog open={!!remakingPostId}>
        <DialogContent showCloseButton={false} className="py-12" aria-describedby={undefined} data-testid="dialog-quick-remake-generating">
          <DialogTitle className="sr-only">{t("Creating Your Post")}</DialogTitle>
          <QuickRemakeGeneratingState progress={quickRemakeProgress} message={quickRemakeMessage} />
        </DialogContent>
      </Dialog>
    </Page>
  );
}
