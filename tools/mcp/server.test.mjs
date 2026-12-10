import assert from "node:assert/strict";
import { mkdtemp, rmdir, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";

const workspaceId = "b6e73872-c8fe-4af5-a6c4-a425bd405611";
const postId = "24be3690-4161-4686-99da-3fb0895969a1";
const carouselId = "6c73708d-02ce-412a-a263-310a9cab69ac";
const imageUrl = "https://cdn.xareable.com/test-art.png";
const token = "simulated-workspace-member";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lF8AAAAASUVORK5CYII=", "base64");
const unexpectedRequests = [];

async function bodyBytes(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
}

test("MCP lists, uploads, saves, and verifies posts using only the company API", async (t) => {
  const artworkDir = await mkdtemp(join(tmpdir(), "xareable-artwork-"));
  t.after(async () => {
    await Promise.all([unlink(join(artworkDir, "test.png")), unlink(join(artworkDir, "fake.jpg"))]);
    await rmdir(artworkDir);
  });
  await writeFile(join(artworkDir, "test.png"), png);
  await writeFile(join(artworkDir, "fake.jpg"), "not an image");

  const posts = new Map();
  let mode = "presign";
  let signedUploads = 0;
  let proxyUploads = 0;
  let rejectAuthorization = false;
  let updates = 0;
  const postsPath = "/api/workspaces/" + workspaceId + "/posts";
  const server = createServer(async (request, response) => {
    try {
      const reply = (status, data) => {
        response.writeHead(status, { "Content-Type": "application/json" });
        response.end(JSON.stringify(data));
      };
      const { pathname, searchParams } = new URL(request.url, origin);
      if (pathname === "/storage-put") {
        assert.equal(request.method, "PUT");
        assert.equal(request.headers.authorization, undefined);
        assert.equal(request.headers["content-type"], "image/png");
        assert.deepEqual(await bodyBytes(request), png);
        signedUploads++;
        response.writeHead(200).end();
        return;
      }
      assert.equal(request.headers.authorization, "Bearer " + token);
      if (rejectAuthorization) {
        reply(401, { message: "Private diagnostics must never appear." });
        return;
      }
      if (pathname === "/api/workspaces") {
        reply(200, {
          schemaReady: true,
          workspaces: [
            { id: workspaceId, slug: "simulagol", name: "SimulaGol", kind: "company", role: "owner" },
            { id: postId, slug: "skale-club", name: "Skale Club", kind: "company", role: "owner" },
          ],
        });
        return;
      }
      if (pathname === "/api/uploads/sign") {
        assert.deepEqual(JSON.parse(await bodyBytes(request)), {
          kind: "workspace-post-image", workspaceId, contentType: "image/png", contentLength: png.length,
        });
        if (mode === "proxy") {
          reply(200, { mode: "proxy", uploadPath: "/api/uploads/direct" });
        } else {
          reply(200, {
            mode: "presign",
            uploadUrl: mode === "wrong-destination" ? "https://example.org/wrong" : origin + "/storage-put",
            publicUrl: imageUrl,
            headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=31536000" },
          });
        }
        return;
      }
      if (pathname === "/api/uploads/direct") {
        const upload = JSON.parse(await bodyBytes(request));
        assert.equal(upload.workspaceId, workspaceId);
        assert.equal(upload.kind, "workspace-post-image");
        assert.deepEqual(Buffer.from(upload.data, "base64"), png);
        proxyUploads++;
        reply(200, { publicUrl: imageUrl });
        return;
      }
      if (pathname === postsPath && request.method === "GET") {
        assert.equal(searchParams.get("view"), "active");
        const page = Number(searchParams.get("page"));
        assert.ok(page === 1 || page === 2);
        reply(200, { posts: page === 1 ? [...posts.values()] : [], totalCount: 13 });
        return;
      }
      if (pathname === postsPath && request.method === "POST") {
        const draft = JSON.parse(await bodyBytes(request));
        const existing = posts.get(draft.id);
        if (existing && (existing.caption !== draft.caption || existing.image_url !== draft.image_url
          || JSON.stringify(existing.image_urls ?? null) !== JSON.stringify(draft.image_urls ?? null))) {
          reply(409, { message: "Private diagnostics must never appear." });
          return;
        }
        const post = existing ?? { ...draft, created_at: "2026-12-10T18:00:00Z" };
        posts.set(draft.id, post);
        reply(existing ? 200 : 201, post);
        return;
      }
      if (pathname.startsWith(postsPath + "/") && request.method === "PUT") {
        const id = pathname.split("/").at(-1);
        assert.ok(posts.has(id));
        const draft = JSON.parse(await bodyBytes(request));
        const post = { ...posts.get(id), ...draft };
        updates++;
        posts.set(id, post);
        reply(200, post);
        return;
      }
      throw new Error(request.method + " " + pathname);
    } catch (error) {
      unexpectedRequests.push(error);
      response.writeHead(500).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const client = new Client({ name: "xareable-test", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("server.mjs", import.meta.url))],
    env: {
      ...getDefaultEnvironment(),
      XAREABLE_ACCESS_TOKEN: token,
      XAREABLE_ARTWORK_DIR: artworkDir,
      XAREABLE_API_ORIGIN: origin,
    },
  });
  await client.connect(transport);
  t.after(() => client.close());

  async function call(name, args, expectedError) {
    const result = await client.callTool({ name, arguments: args });
    if (expectedError) {
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, expectedError);
      assert.doesNotMatch(result.content[0].text, /Private diagnostics/);
    } else {
      assert.notEqual(result.isError, true, result.content[0].text);
      return result.structuredContent;
    }
  }

  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name }) => name), ["get_workspace", "list_posts", "upload_artwork", "save_draft"]);
  assert.equal((await call("get_workspace", {})).slug, "simulagol");
  const firstPage = await call("list_posts", {});
  assert.equal(typeof firstPage.next_cursor, "string");
  assert.equal((await call("list_posts", { cursor: firstPage.next_cursor })).next_cursor, null);
  await call("list_posts", { cursor: "invalid" }, /next_cursor/);

  await call("upload_artwork", { filename: "../test.png" }, /invalid|pattern/i);
  await call("upload_artwork", { filename: "fake.jpg" }, /do not match/);
  const { image_url } = await call("upload_artwork", { filename: "test.png" });
  assert.equal(image_url, imageUrl);
  assert.equal(signedUploads, 1);

  const draft = { action: "create", id: postId, caption: "Seu clube. A próxima história.", image_url };
  assert.equal((await call("save_draft", draft)).id, postId);
  assert.equal((await call("save_draft", draft)).id, postId);
  assert.equal(posts.size, 1);
  assert.equal(signedUploads, 1);
  await call("save_draft", { ...draft, caption: "Different" }, /check for an existing ID/i);
  await call("save_draft", { ...draft, action: "update", caption: "Legenda revisada." });
  assert.equal(updates, 1);
  const readback = (await call("list_posts", {})).posts[0];
  assert.equal(readback.caption, "Legenda revisada.");
  assert.equal(readback.image_url, imageUrl);
  assert.equal(readback.publication_status, null);

  const slides = [imageUrl, ...Array.from({ length: 5 }, (_, index) => `https://cdn.xareable.com/slide-${index + 2}.png`)];
  const carousel = { ...draft, id: carouselId, image_urls: slides };
  await call("save_draft", { ...carousel, image_url: slides[1] }, /first carousel slide/i);
  await call("save_draft", { ...carousel, image_urls: [slides[0], slides[0]] }, /distinct carousel image URLs/i);
  assert.deepEqual((await call("save_draft", carousel)).image_urls, slides);
  assert.deepEqual((await call("save_draft", carousel)).image_urls, slides);
  await call("save_draft", { ...carousel, image_urls: [slides[0], ...slides.slice(1).reverse()] }, /check for an existing ID/i);
  const edit = { ...draft, id: carouselId, action: "update", caption: "Carousel edit." };
  assert.deepEqual((await call("save_draft", edit)).image_urls, slides);
  const list = (await call("list_posts", {})).posts;
  assert.deepEqual(list.find(({ id }) => id === carouselId).image_urls, slides);
  assert.equal((await call("save_draft", { ...edit, image_urls: null })).image_urls, null);

  mode = "wrong-destination";
  await call("upload_artwork", { filename: "test.png" }, /unexpected response/);
  assert.equal(signedUploads, 1);
  mode = "proxy";
  assert.equal((await call("upload_artwork", { filename: "test.png" })).image_url, imageUrl);
  assert.equal(proxyUploads, 1);
  rejectAuthorization = true;
  await call("get_workspace", {}, /authorization is missing or expired/i);
  assert.deepEqual(unexpectedRequests, []);
});
