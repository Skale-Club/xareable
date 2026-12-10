import sharp from "sharp";
import { z } from "zod";

export const SIMULAGOL_ORIGIN = "https://simulagol.com";
const API_ORIGIN = "https://api.simulagol.com";
const articleId = /^[a-f0-9]{32}$/;
export const MAX_ARTWORK_BYTES = 5_000_000;

const articleSchema = z.object({
  id: z.string().regex(articleId),
  version: z.number().int().positive(),
  milestone: z.string().optional(),
  competition: z.string().max(100),
  headline: z.string().trim().min(1).max(512),
  paragraphs: z.array(z.string()).min(1),
  evidence: z.array(z.object({ kind: z.string(), sourceIds: z.array(z.string().min(1).max(100)) })).optional(),
  publishedAt: z.string().datetime({ offset: true }),
  media: z.object({ png: z.string().optional(), poster: z.string().optional() }).nullish(),
});

export type SourceArticle = z.infer<typeof articleSchema>;

export class EditorialError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function articleIdFromUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new EditorialError(400, "Informe o link de uma notícia do SimulaGol.");
  }
  const match = /^\/news\/articles\/([a-f0-9]{32})\/?$/.exec(url.pathname);
  if (url.origin !== SIMULAGOL_ORIGIN || url.username || url.password || !match) {
    throw new EditorialError(400, "Informe o link de uma notícia do SimulaGol.");
  }
  return match[1];
}

export function articleUrl(id: string): string {
  return new URL("/news/articles/" + id + "/", SIMULAGOL_ORIGIN).href;
}

export function articleArtwork(article: SourceArticle): string | null {
  for (const input of [article.media?.png, article.media?.poster]) {
    if (!input?.startsWith("/api/public/v1/news/")) continue;
    const url = new URL(input, SIMULAGOL_ORIGIN);
    const path = "/api/public/v1/news/" + article.id + "/artwork.";
    if (url.origin === SIMULAGOL_ORIGIN &&
        (url.pathname === path + "png" || url.pathname === path + "svg") &&
        url.searchParams.get("version") === String(article.version)) return url.href;
  }
  return null;
}

export function articleIdentity(article: SourceArticle) {
  const award = article.milestone === "championship"
    ? article.evidence?.find(item => item.kind === "official_trophy_award")?.sourceIds[0]
    : undefined;
  return award
    ? { source_key: "award:" + award, category: "champion" as const }
    : { source_key: "article:" + article.id, category: "news" as const };
}

async function sourceBody(url: string, bytes: number, mime?: string): Promise<Buffer> {
  const response = await fetch(url, {
    redirect: "error",
    cache: "no-store",
    headers: { "cache-control": "no-cache" },
    signal: AbortSignal.timeout(8000),
  });
  if (response.status === 404 || response.status === 410) {
    throw new EditorialError(409, "O conteúdo não está mais disponível no SimulaGol.");
  }
  const contentType = response.headers.get("content-type")?.split(";")[0];
  if (!response.ok || !response.body || (mime && contentType !== mime)) {
    await response.body?.cancel();
    throw new EditorialError(502, "O SimulaGol não disponibilizou o conteúdo esperado.");
  }
  const chunks: Uint8Array[] = [];
  const reader = response.body.getReader();
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, total);
      total += value.byteLength;
      if (total > bytes) {
        await reader.cancel();
        throw new EditorialError(413, "O arquivo de origem ultrapassa o limite.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function loadSourceArticle(id: string, forDispatch = false): Promise<SourceArticle> {
  const url = new URL("/api/public/v1/news/" + id, API_ORIGIN);
  if (forDispatch) url.searchParams.set("editorial", "1");
  const result = articleSchema.parse(JSON.parse((await sourceBody(
    url.href, 300_000, "application/json",
  )).toString()));
  if (result.id !== id) throw new EditorialError(502, "A notícia retornada não corresponde ao link.");
  return result;
}

const feedSchema = z.object({
  items: z.array(articleSchema),
  nextCursor: z.string().regex(/^\d{1,18}$/).nullish(),
});

export async function loadChampionPage(cursor?: string) {
  const url = new URL("/api/public/v1/news", API_ORIGIN);
  url.search = new URLSearchParams({ milestone: "championship", limit: "50", ...(cursor && { after: cursor }) }).toString();
  return feedSchema.parse(JSON.parse((await sourceBody(url.href, 2_500_000, "application/json")).toString()));
}

export async function normalizeArtwork(bytes: Buffer, officialSvg = false): Promise<Buffer> {
  try {
    if (officialSvg) {
      const svg = bytes.toString("utf8");
      if (/<!DOCTYPE|<!ENTITY|<script|<foreignObject|@import|xml:base/i.test(svg) ||
          [...svg.matchAll(/(?:href\s*=\s*["']|url\(\s*["']?)([^'")\s]+)/gi)]
            .some(([, value]) => !value.startsWith("#") && !/^data:(image\/(?:png|jpeg|webp)|font\/woff2?);base64,/i.test(value))) {
        throw new Error("Unsupported reference in official artwork.");
      }
    }
    const image = sharp(bytes, { limitInputPixels: 16_000_000, failOn: "error" });
    const { format, width, height } = await image.metadata();
    if (!width || !height || !(officialSvg ? format === "svg" : format && ["png", "jpeg", "webp"].includes(format))) {
      throw new Error("Unsupported artwork format.");
    }
    return await image.resize(1080, 1080, { fit: "contain", background: "#101821" })
      .flatten({ background: "#101821" }).jpeg({ quality: 88 }).toBuffer();
  } catch {
    throw new EditorialError(422, "Não foi possível preparar a arte. Envie uma imagem PNG, JPEG ou WebP válida.");
  }
}

export async function loadSourceArtwork(url: string): Promise<Buffer> {
  const isSvg = new URL(url).pathname.endsWith(".svg");
  return normalizeArtwork(await sourceBody(url, MAX_ARTWORK_BYTES, isSvg ? "image/svg+xml" : "image/png"), isSvg);
}
