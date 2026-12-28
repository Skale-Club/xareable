import { consumeGeneration, GenerationFailure, type SSECallbacks } from "./generation-response";
import { getAuthHeaders } from "./queryClient";
import { supabase } from "./supabase";

// Only read back the original request. A retry of a paid operation is never automatic.
async function findSavedResult(url: string, key: string, postId?: string) {
  const db = supabase();
  if (url === "/api/edit-post" && postId) {
    const { data } = await db.from("post_versions").select("id,version_number,image_url,thumbnail_url,posts!inner(caption)")
      .eq("post_id", postId).eq("idempotency_key", key).maybeSingle();
    if (!data) return;
    const post = Array.isArray(data.posts) ? data.posts[0] : data.posts;
    return { ...data, version_id: data.id, caption: post?.caption };
  }
  const { data: post } = await db.from("posts").select("*").eq("idempotency_key", key).maybeSingle();
  if (!post) return;
  if (post.content_type !== "carousel") return { post };
  const { data: slides } = await db.from("post_slides").select("slide_number,image_url").eq("post_id", post.id).order("slide_number");
  if (slides?.length) return { post, slides, status: post.status, caption: post.caption, saved_slide_count: slides.length };
}

export async function fetchSSE(url: string, body: { idempotency_key?: string; post_id?: string; [key: string]: unknown },
  callbacks: SSECallbacks, signal?: AbortSignal) {
  const headers = await getAuthHeaders();
  try {
    const response = await fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body), credentials: "include", signal,
    });
    await consumeGeneration(response, callbacks);
  } catch (error) {
    if (signal?.aborted || (error instanceof GenerationFailure && (error.status ?? 0) < 500)) throw error;
    const recovered = body.idempotency_key && await findSavedResult(url, body.idempotency_key, body.post_id).catch(() => null);
    if (recovered) {
      callbacks.onComplete?.({ ...recovered, recovered: true });
      return;
    }
    if (error instanceof GenerationFailure && error.status !== 504) throw error;
    throw new Error("Connection interrupted. Check your gallery before retrying.");
  }
}
