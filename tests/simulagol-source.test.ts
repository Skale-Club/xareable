import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import {
  articleArtwork, articleIdFromUrl, articleIdentity, articleUrl, loadChampionPage,
  loadSourceArticle, loadSourceArtwork, normalizeArtwork, type SourceArticle,
} from "../server/services/simulagol-source.js";

const id = "a".repeat(32);
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="navy"/></svg>';
const article: SourceArticle = {
  id,
  version: 2,
  milestone: "championship",
  competition: "cup",
  headline: "Aurora wins the cup",
  paragraphs: ["Result recorded by the game."],
  publishedAt: "2026-12-08T20:00:00.000Z",
  evidence: [{ kind: "official_trophy_award", sourceIds: ["award-1"] }],
  media: { poster: "/api/public/v1/news/" + id + "/artwork.svg?version=2" },
};

test("uses canonical public article URLs and official award identity", () => {
  assert.equal(articleIdFromUrl(articleUrl(id)), id);
  assert.throws(() => articleIdFromUrl("https://other.example/news/articles/" + id));
  assert.throws(() => articleIdFromUrl("https://username@simulagol.com/news/articles/" + id));
  assert.deepEqual(articleIdentity(article), { source_key: "award:award-1", category: "champion" });
  assert.deepEqual(articleIdentity({ ...article, evidence: [] }), { source_key: "article:" + id, category: "news" });
  assert.equal(articleArtwork({ ...article, version: 3 }), null);
  assert.equal(articleArtwork({ ...article, media: { png: "https://other.example/artwork.png" } }), null);
});

test("turns official SVG and uploaded PNG into a square JPEG and rejects external SVG references", async () => {
  const result = await normalizeArtwork(Buffer.from(svg), true);
  const metadata = await sharp(result).metadata();
  assert.deepEqual([metadata.format, metadata.width, metadata.height], ["jpeg", 1080, 1080]);
  const upload = await sharp(result).png().toBuffer();
  assert.equal((await sharp(await normalizeArtwork(upload)).metadata()).format, "jpeg");
  await assert.rejects(() => normalizeArtwork(Buffer.from(svg), false));
  await assert.rejects(() => normalizeArtwork(Buffer.from(svg.replace("</svg>", '<image href="https://other.example/a.png"/></svg>')), true));
});

test("reads only bounded source routes and treats a held article as unavailable", async (t) => {
  const urls: string[] = [];
  let held = false;
  t.mock.method(globalThis, "fetch", async (input: string, options: RequestInit) => {
    urls.push(input);
    assert.equal(options.redirect, "error");
    if (input.includes("artwork.svg")) return new Response(svg, { headers: { "content-type": "image/svg+xml" } });
    if (input.includes("?milestone=")) return Response.json({ items: [article], nextCursor: "42" });
    return held ? new Response(null, { status: 404 }) : Response.json(article);
  });
  const page = await loadChampionPage("60");
  assert.equal(page.nextCursor, "42");
  const fromSource = await loadSourceArticle(id);
  assert.equal(fromSource.version, 2);
  assert.equal((await sharp(await loadSourceArtwork(articleArtwork(fromSource)!)).metadata()).format, "jpeg");
  held = true;
  await assert.rejects(() => loadSourceArticle(id), { status: 409 });
  assert.deepEqual(urls.map(url => new URL(url).host), ["api.simulagol.com", "api.simulagol.com", "simulagol.com", "api.simulagol.com"]);
});
