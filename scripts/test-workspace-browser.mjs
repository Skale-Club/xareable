import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.XAREABLE_PLAYWRIGHT_MODULE || "playwright-core");
const dist = resolve(process.env.XAREABLE_FRONTEND_DIST || fileURLToPath(new URL("../dist/public/", import.meta.url)));
const types = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml" };
const app = resolve(dist, "_app.html");
assert.ok(existsSync(app), "Build Xareable before running the browser smoke test.");
// Playwright serves the production assets in memory. No HTTP server or live app is needed.
const origin = "https://workspace-browser.invalid";

const user = {
  id: "024e6d3c-7a43-4a46-b5d7-67dc053a4ba7", email: "workspace-browser@example.invalid",
  aud: "authenticated", role: "authenticated", app_metadata: { provider: "google", providers: ["google"] },
  user_metadata: {}, created_at: "2026-01-01T00:00:00Z",
};
const personal = {
  id: "2bc2834e-14e1-4a85-95a4-806c648a0bed", name: "Existing Studio", kind: "personal",
  slug: "personal-test", language: "en", timezone: "America/New_York", is_skale_club: false, role: "owner",
};
const company = {
  id: "0d453aa8-f21d-4ea2-a0d4-bba42cd2ce9c", name: "SimulaGol", kind: "company",
  slug: "simulagol", language: "pt", timezone: "America/Sao_Paulo", is_skale_club: false, role: "owner",
};
const logoUrl = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const invitedCompany = { ...company, id: "d8ad7850-0496-46ba-b15d-cb68012ba844", name: "Harbor Company", slug: "harbor-company" };
const invitationReceipts = [
  { id: "introduction-one", workspace_id: company.id },
  { id: "introduction-two", workspace_id: invitedCompany.id },
];
let offeredInvitations = [];
let invitationFailure = false;
let brandConfigured = true;
let created = false;
let saves = 0;
let companyDraft = null;
const draftCopies = [];
const carouselSlides = Array.from({ length: 3 }, (_, i) => "https://assets.example.invalid/carousel-" + (i + 1) + ".png");
let companyDraftTrashed = false;
let companyLogo = null;
let companyProfile = null;
let companyRole = "owner";
let companyAvailable = true;
let legacyWorkspaceRequests = 0;
let generationAvailable = false;
let platformLimit = 0;
let generated = null;
let automationTrack = null;
let scheduledItem = null;
const generatedPostId = "d147c450-5076-4899-bca5-f389af76ac4e";
const trackId = "1114ebf6-a699-4fac-b7fe-1919a53d79b5";
const itemId = "bb3610ea-e09b-4e2a-bd84-da1a60055661";
const personalPostId = "07e7fc3f-5c0b-4362-8fc3-2972d24b944b";
const personalPost = { id: personalPostId, created_at: new Date().toISOString(), content_type: "image",
  caption: "Existing Studio post", image_url: logoUrl, thumbnail_url: logoUrl, ai_prompt_used: "Summer sale",
  generation_params: { content_language: "pt", aspect_ratio: "1:1" } };
const versions = [{ id: trackId, post_id: personalPostId, version_number: 8, image_url: logoUrl, thumbnail_url: logoUrl }];
const edits = [];
const publications = [];
let isAdmin = true;
let checkoutChecks = 0;
let paymentsEnabled = true;
let failProfile = false;
let identityPilot = false;
let identityExchanges = 0;
let settings = { name: "SimulaGol", language: "pt", timezone: company.timezone, website_url: "",
  company_type: "", brand_colors: [], style_description: "" };

let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.XAREABLE_CHROME_PATH,
    headless: true,
  });
  const context = await browser.newContext({ locale: "en-US", serviceWorkers: "block" });
  await context.addInitScript(({ user }) => {
    const expires_at = Math.floor(Date.now() / 1000) + 86400;
    const access_token = "eyJhbGciOiJIUzI1NiJ9." + btoa(JSON.stringify({ exp: expires_at, sub: user.id })) + ".fixture";
    if (!localStorage.getItem("sb-fixture-xareable-auth-token")) {
      localStorage.setItem("sb-fixture-xareable-auth-token", JSON.stringify({
        access_token, refresh_token: "fixture-refresh", expires_at, expires_in: 86400, token_type: "bearer", user,
      }));
    }
  }, { user });

  await context.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const mockSupabase = "https://fixture-xareable.supabase.co";
    const json = value => route.fulfill({
      status: 200, json: value, headers: { "Access-Control-Allow-Origin": origin },
    });

    if (url.origin === mockSupabase) {
      if (req.method() === "OPTIONS") {
        return route.fulfill({ status: 204, headers: {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
          "Access-Control-Allow-Headers": req.headers()["access-control-request-headers"] || "*",
        } });
      }
      if (url.pathname === "/auth/v1/user") return json(user);
      if (url.pathname === "/rest/v1/profiles") {
        if (failProfile) return route.fulfill({ status: 403, json: { message: "Fixture error" },
          headers: { "Access-Control-Allow-Origin": origin } });
        return json([{ id: user.id, email: user.email, is_admin: isAdmin, is_affiliate: false }]);
      }
      if (url.pathname === "/rest/v1/brands") {
        return json(brandConfigured ? [{ id: personal.id, user_id: user.id, company_name: personal.name, company_type: "Studio", mood: "clean", logo_url: logoUrl }] : []);
      }
      if (url.pathname === "/rest/v1/posts") {
        if (url.searchParams.has("id")) return json(personalPost);
        assert.equal(url.searchParams.get("user_id"), "eq." + user.id);
        if (req.method() === "HEAD") {
          return route.fulfill({ status: 200, headers: { "Content-Range": "0-0/1", "Access-Control-Allow-Origin": origin,
            "Access-Control-Expose-Headers": "content-range" } });
        }
        return json([personalPost]);
      }
      if (url.pathname === "/rest/v1/post_versions") return json(versions);
      return json([]);
    }

    if (url.origin === "https://assets.example.invalid" && req.method() === "GET") {
      return route.fulfill({ status: 200, contentType: "image/gif", body: Buffer.from(logoUrl.split(",")[1], "base64") });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/billing/me") return json({ profile: { subscription_status: "none" }, payments_enabled: paymentsEnabled });
    if (url.pathname === "/api/billing/overview") return json({ controls: { usage_budget_enabled: false }, credit_pack_options_micros: [] });
    if (url.pathname === "/api/billing/checkout-status") {
      assert.deepEqual(req.postDataJSON(), { sessionId: "cs_test_fixture" });
      return json({ status: ++checkoutChecks === 1 ? "pending" : "confirmed" });
    }
    if (url.pathname === "/api/style-catalog") return route.fulfill({ status: 503, json: { message: "Offline fixture" } });
    if (url.pathname === "/api/edit-post") {
      edits.push(req.postDataJSON());
      const version = { ...versions[0], version_number: 11, id: itemId };
      versions.push(version);
      personalPost.caption = "Updated caption";
      return route.fulfill({ contentType: "text/event-stream", body:
        `event: progress\ndata: {"phase":"saving","message":"Saving","progress":90}\n\nevent: complete\ndata: ${JSON.stringify({ ...version, caption: personalPost.caption })}\n\n` });
    }
    if (url.pathname === "/api/social/status") return json({ configured: true, mode: "byok" });
    if (url.pathname === "/api/social/accounts") return json({ configured: true, accounts: [
      { id: personal.id, platform: "instagram", username: "fictional", is_active: true, connection_mode: "byok" },
    ] });
    if (url.pathname === "/api/social/publications") return json({ publications: [] });
    if (url.pathname === "/api/social/publish") {
      publications.push(req.postDataJSON());
      return json({ publications: [{ status: "published" }] });
    }
    if (url.pathname === "/api/config") {
      return json({ supabaseUrl: mockSupabase, supabaseAnonKey: "fixture-anon-key",
        firebase: identityPilot ? { apiKey: "fixture", projectId: "fixture", authDomain: "fixture.invalid" } : null });
    }
    if (url.pathname === "/api/auth/session") return json(identityExchanges
      ? { user, accessToken: "fixture-token", expiresAt: Date.now() + 3600000 } : { user: null });
    if (url.pathname === "/api/auth/identity") {
      assert.deepEqual(req.postDataJSON(), { purpose: "login", idToken: "fixture-google" });
      identityExchanges++;
      return json({ status: "active" });
    }
    if (url.pathname === "/api/workspaces" && req.method() === "POST") {
      const body = req.postDataJSON();
      assert.equal(body.name, company.name);
      assert.equal(body.owner_email, user.email);
      assert.equal(body.timezone, company.timezone);
      assert.ok(req.headers().authorization?.startsWith("Bearer "));
      created = true;
      return route.fulfill({ status: 201, json: { workspace: company, created: true, ownerStatus: "added" } });
    }
    if (url.pathname === "/api/workspaces") {
      const workspaces = [personal];
      if (created && companyAvailable) workspaces.push({ ...company, role: companyRole, logo_url: companyLogo });
      if (offeredInvitations.some(invite => invite.workspace_id === invitedCompany.id)) workspaces.push(invitedCompany);
      return json({ workspaces, schemaReady: true, isPlatformAdmin: true, canCreateCompany: true });
    }
    if (url.pathname === "/api/admin/workspaces") {
      return json({ workspaces: created ? [{ ...company, member_count: 1, owners: [user.email] }] : [], schemaReady: true });
    }
    if (url.pathname === "/api/admin/workspaces/" + company.id + "/generation") {
      if (req.method() === "PUT") {
        const policy = req.postDataJSON();
        assert.deepEqual(policy, { platform_monthly_limit: 5, own_key_enabled: false });
        platformLimit = policy.platform_monthly_limit;
        generationAvailable = platformLimit > 0;
      }
      return json({ platform_monthly_limit: platformLimit, own_key_enabled: false });
    }
    if (url.pathname === "/api/workspaces/accept-invites") {
      if (invitationFailure) return route.fulfill({ status: 503, json: { message: "Could not check company invitations." } });
      return json({ accepted: 0, invitations: offeredInvitations });
    }
    const zernioPath = "/api/workspaces/" + company.id + "/zernio";
    const zernioProfile = { id: "simula-fixture-profile", name: "SimulaGol profile" };
    if (url.pathname === zernioPath || url.pathname.startsWith(zernioPath + "/")) {
      assert.equal(companyRole, "owner");
      if (url.pathname === zernioPath + "/profiles" && req.method() === "POST") {
        assert.equal(req.postDataJSON().api_key, "fixture-company-key");
        return json({ profiles: [zernioProfile, { id: "other-fixture-profile", name: "Other profile" }] });
      }
      if (url.pathname === zernioPath && req.method() === "PUT") {
        assert.equal(req.postDataJSON().profile_id, zernioProfile.id);
        assert.equal(req.postDataJSON().api_key, "fixture-company-key");
        companyProfile = zernioProfile;
      }
      if (url.pathname === zernioPath + "/accounts") {
        return json({ profile_id: zernioProfile.id, accounts: [{ id: "company-ig", platform: "instagram", name: "simula.gol.fixture", active: true },
          { id: "company-tt", platform: "tiktok", name: "simula.gol.videos", active: true }] });
      }
      return json({ profile: companyProfile, can_save: true });
    }
    if (url.pathname === "/api/uploads/sign" && req.method() === "POST") {
      assert.ok(["workspace-logo", "workspace-post-image"].includes(req.postDataJSON().kind));
      assert.equal(req.postDataJSON().workspaceId, company.id);
      return json({ mode: "proxy", uploadPath: "/api/uploads/direct" });
    }
    if (url.pathname === "/api/uploads/direct" && req.method() === "POST") {
      assert.equal(req.postDataJSON().workspaceId, company.id);
      return json({ publicUrl: req.postDataJSON().kind === "workspace-logo"
        ? "https://assets.example.invalid/company.png"
        : "https://assets.example.invalid/draft.png" });
    }
    if (url.pathname === "/api/workspaces/" + company.id + "/settings/logo" && req.method() === "PUT") {
      companyLogo = req.postDataJSON().logo_url;
      return json({ logo_url: companyLogo });
    }
    const postsPath = "/api/workspaces/" + company.id + "/posts";
    const generationPath = "/api/workspaces/" + company.id + "/generation";
    const autopilotPath = "/api/workspaces/" + company.id + "/autopilot";
    if (url.pathname === generationPath) {
      return json({ sources: generationAvailable ? ["platform"] : [], own_key_enabled: false, has_own_key: false });
    }
    if (url.pathname === generationPath + "/posts" && req.method() === "POST") {
      assert.equal(req.postDataJSON().prompt, "SimulaGol club launch");
      assert.equal(req.postDataJSON().source, "platform");
      generated = { id: generatedPostId, caption: "SimulaGol generated launch", created_at: "2026-12-09T15:00:00Z",
        image_url: "https://assets.example.invalid/company-launch.jpg" };
      return json(generated);
    }
    if (url.pathname === postsPath + "/publish-targets") {
      return json(companyProfile ? [{ id: "company-ig", platform: "instagram", name: "simula.gol.fixture" },
        { id: "company-tt", platform: "tiktok", name: "simula.gol.videos" }] : []);
    }
    if (url.pathname === postsPath + "/" + generatedPostId + "/publish") {
      assert.deepEqual(req.postDataJSON().account_ids, ["company-ig"]);
      generated = { ...generated, publication_status: "submitted" };
      return json({ status: "submitted" });
    }
    if (url.pathname === postsPath + "/" + generatedPostId + "/refresh-publication") {
      generated = { ...generated, publication_status: "published" };
      return json({ status: "published" });
    }
    if (url.pathname === autopilotPath) {
      return json({ tracks: automationTrack ? [automationTrack] : [], items: scheduledItem ? [scheduledItem] : [] });
    }
    if (url.pathname === autopilotPath + "/tracks" && req.method() === "POST") {
      const input = req.postDataJSON();
      assert.equal(input.name, "SimulaGol news");
      assert.equal(input.is_active, true);
      assert.equal(input.approval_mode, "manual");
      assert.deepEqual(input.account_ids, ["company-ig"]);
      automationTrack = { ...input, id: trackId, next_slot_at: "2026-12-10T12:00:00Z", paused_reason: null, consecutive_failures: 0 };
      scheduledItem = { id: itemId, track_id: trackId, scheduled_for: automationTrack.next_slot_at, status: "awaiting_approval",
        post: { ...generated, caption: "Scheduled company caption" }, error_message: null };
      return json({ id: trackId });
    }
    if (url.pathname === autopilotPath + "/items/" + itemId + "/review") {
      assert.deepEqual(req.postDataJSON(), { approve: true });
      scheduledItem.status = "approved";
      return route.fulfill({ status: 204 });
    }
    if (url.pathname === postsPath) {
      assert.ok(created);
      assert.ok(req.headers().authorization?.startsWith("Bearer "));
      if (req.method() === "POST") {
        const saved = { ...req.postDataJSON(), revision: 1, created_at: "2026-01-01T00:00:00Z" };
        if (companyDraft) draftCopies.push(saved);
        else companyDraft = saved;
        return route.fulfill({ status: 201, json: saved });
      }
      const shown = companyDraft && companyDraftTrashed === (url.searchParams.get("view") === "trash");
      const posts = shown ? [companyDraft] : [];
      if (url.searchParams.get("view") === "active") {
        if (generated) posts.unshift(generated);
        posts.push(...draftCopies);
      }
      const visiblePosts = url.searchParams.get("include_revision") === "1" ? posts : posts.map(({ revision, ...post }) => post);
      return json({ posts: visiblePosts, totalCount: posts.length });
    }
    if (companyDraft && url.pathname === postsPath + "/" + companyDraft.id + "/trash" && req.method() === "PATCH") {
      const { trashed } = req.postDataJSON();
      assert.equal(typeof trashed, "boolean");
      companyDraftTrashed = trashed;
      return route.fulfill({ status: 204 });
    }
    if (companyDraft && url.pathname === postsPath + "/" + companyDraft.id && req.method() === "PUT") {
      const { expected_revision, ...draft } = req.postDataJSON();
      if (expected_revision !== companyDraft.revision) {
        return route.fulfill({ status: 409, json: {
          code: "draft_conflict", message: "This draft changed after you opened it.", current: companyDraft,
        } });
      }
      companyDraft = { ...companyDraft, ...draft, revision: companyDraft.revision + 1 };
      return json(companyDraft);
    }
    if (url.pathname === "/api/workspaces/" + company.id + "/settings") {
      assert.ok(created);
      if (req.method() === "PUT") {
        settings = req.postDataJSON();
        assert.equal(settings.name, company.name);
        saves++;
      }
      return json(settings);
    }
    if (url.pathname === "/api/trash" || url.pathname.startsWith("/api/autopost/")) legacyWorkspaceRequests++;
    if (url.pathname.startsWith("/api/")) return json({});
    const file = extname(url.pathname) ? resolve(dist, "." + url.pathname) : app;
    if (!file.startsWith(dist + sep) || !existsSync(file)) return route.fulfill({ status: 404 });
    if (identityPilot && file.endsWith(".js") && readFileSync(file, "utf8").includes(" as signInWithPopup")) {
      // Replace the provider SDK at the network boundary. Leave the actual home dialog and session code in place.
      return route.fulfill({ contentType: "text/javascript", body: `
        export const getAuth = () => ({ useDeviceLanguage() {} });
        export const setPersistence = async () => {};
        export class GoogleAuthProvider { setCustomParameters() {} }
        export function signInWithPopup() {
          return new Promise((resolve, reject) => {
            window.finishGoogle = ok => ok ? resolve({ user: { getIdToken: async () => 'fixture-google' } })
              : reject({ code: 'auth/popup-closed-by-user' });
          });
        }` });
    }
    return route.fulfill({ path: file, contentType: types[extname(file)] });
  });

  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const checkWidth = async state => {
    const original = page.viewportSize();
    await page.evaluate(() => Promise.all(document.getAnimations().filter(a =>
      a.effect?.getTiming().iterations === 1).map(a => a.finished.catch(() => {}))));
    for (const width of [320, 360, 390, 480, 640, 700, 768, 820, 900, 1024, 1100, 1180, 1280, 1366, 1440, 1680, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      const overflowing = await page.evaluate(async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const root = document.documentElement;
        if (root.scrollWidth > root.clientWidth) return "page";
        const area = [...document.querySelectorAll("body *")].find(el => el.clientWidth && el.scrollWidth > el.clientWidth &&
          el.tagName !== "TEXTAREA" && ["auto", "scroll"].includes(getComputedStyle(el).overflowX));
        if (!area) return null;
        const outside = [...area.querySelectorAll("*")].filter(el => el.getBoundingClientRect().right > area.getBoundingClientRect().right + 1);
        return [area.dataset.testid || String(area.className).slice(0, 40), area.scrollWidth - area.clientWidth,
          ...outside.slice(0, 3).map(el => el.dataset.testid || String(el.className).slice(0,60))].join(" ");
      });
      if (overflowing) {
        errors.push(`${state} at ${width}px: ${overflowing}`);
        console.error(errors.at(-1));
      }
    }
    await page.setViewportSize(original);
  };
  await page.goto(origin + "/admin/workspaces");
  await page.getByTestId("button-create-workspace").click();
  await page.locator("#workspace-name").fill(company.name);
  await page.locator("#workspace-owner").fill(user.email);
  await page.locator("#new-workspace-timezone").fill(company.timezone);
  await page.getByRole("button", { name: "Create company", exact: true }).click();
  await page.getByRole("dialog", { name: "Create company" }).waitFor({ state: "hidden" });
  await page.getByTestId("platform-company-simulagol").waitFor();
  assert.equal(await page.getByTestId("workspace-card-personal-test").count(), 0);
  await page.getByTestId("btn-exit-admin").click();
  await page.getByTestId("card-post-" + personalPostId).waitFor();
  const switcher = page.getByRole("button", { name: `Switch company: ${personal.name}` });
  const workspaceMenu = page.getByTestId("menu-workspace-switcher");
  const closeWorkspaceMenu = async () => {
    await page.getByTestId("switch-workspace-personal-test").click();
    await workspaceMenu.waitFor({ state: "hidden" });
  };
  for (const target of [switcher.getByTestId("sidebar-brand-logo"), switcher.getByText(personal.name)]) {
    await target.click();
    await workspaceMenu.waitFor({ state: "visible" });
    assert.ok(page.url().endsWith("/dashboard"));
    await closeWorkspaceMenu();
  }
  const switcherBounds = await switcher.boundingBox();
  assert.ok(switcherBounds);
  await switcher.click({ position: { x: switcherBounds.width - 12, y: 12 } });
  await workspaceMenu.waitFor({ state: "visible" });
  await closeWorkspaceMenu();
  await switcher.press("Enter");
  await workspaceMenu.waitFor({ state: "visible" });
  await page.getByTestId("switch-workspace-simulagol").press("Enter");
  await page.getByTestId("workspace-posts-page").waitFor();
  await page.getByText("This workspace has no posts yet.").waitFor();
  assert.equal(await page.getByTestId("card-post-" + personalPostId).count(), 0);
  assert.equal(await page.getByTestId("nav-workspaces").count(), 0);
  assert.equal(await page.getByTestId("platform-companies").count(), 0);
  assert.equal(await page.getByTestId("nav-new-post").count(), 0);
  await page.getByTestId("nav-autopilot").click();
  await page.getByTestId("workspace-autopilot-page").waitFor();
  await page.getByText("No tracks yet.").waitFor();
  await page.getByTestId("nav-new-draft").click();
  await page.waitForURL("**/dashboard");
  await page.getByLabel("Caption", { exact: true }).fill("SimulaGol draft");
  await page.getByRole("button", { name: "Save draft" }).click();
  await page.getByText("SimulaGol draft", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Edit draft" }).click();
  await page.getByLabel("Caption", { exact: true }).fill("SimulaGol updated draft");
  const draftImage = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAI+fS6UAAAAASUVORK5CYII=", "base64");
  await page.getByLabel("Upload image", { exact: true }).setInputFiles({ name: "draft.png", mimeType: "image/png", buffer: draftImage });
  await page.waitForFunction(() => document.querySelector("#workspace-post-image")?.value === "https://assets.example.invalid/draft.png");
  await page.getByRole("button", { name: "Save draft" }).click();
  await page.getByText("SimulaGol updated draft", { exact: true }).waitFor();
  companyDraft = { ...companyDraft, image_url: carouselSlides[0], image_urls: [...carouselSlides] };
  await page.reload();
  const card = page.getByTestId("workspace-post-" + companyDraft.id);
  await card.getByRole("button", { name: "Edit draft" }).click();
  const feedEditor = page.getByRole("dialog", { name: "Edit draft" });
  await feedEditor.getByRole("button", { name: "Story", exact: true }).click();
  page.once("dialog", async dialog => {
    assert.match(dialog.message(), /discard media kept in the other formats/i);
    await dialog.dismiss();
  });
  await feedEditor.getByRole("button", { name: "Save draft" }).click();
  await feedEditor.getByRole("button", { name: "Feed", exact: true }).click();
  const slideOrder = feedEditor.getByRole("list", { name: "Slide order" });
  assert.deepEqual(await slideOrder.locator("img").evaluateAll(images => images.map(image => image.src)), carouselSlides);

  const otherTab = await context.newPage();
  otherTab.setDefaultTimeout(8000);
  await otherTab.goto(origin + "/dashboard");
  await otherTab.getByTestId("workspace-post-" + companyDraft.id).getByRole("button", { name: "Edit draft" }).click();
  const otherEditor = otherTab.getByRole("dialog", { name: "Edit draft" });
  await otherEditor.getByLabel("Caption", { exact: true }).fill("Conflicting caption from the second tab");

  await feedEditor.getByRole("button", { name: "Move slide down (2)" }).click();
  await feedEditor.getByRole("button", { name: "Save draft" }).click();
  await feedEditor.waitFor({ state: "hidden" });
  const savedOrder = [carouselSlides[0], carouselSlides[2], carouselSlides[1]];
  assert.deepEqual(companyDraft.image_urls, savedOrder);
  await otherEditor.getByRole("button", { name: "Save draft" }).click();
  await otherEditor.getByText("View saved version").click();
  await otherEditor.getByText("SimulaGol updated draft", { exact: true }).waitFor();
  assert.equal(await otherEditor.getByLabel("Caption", { exact: true }).inputValue(), "Conflicting caption from the second tab");
  await otherEditor.getByRole("button", { name: "Save my edits as a new draft" }).click();
  await otherEditor.waitFor({ state: "hidden" });
  assert.deepEqual(draftCopies[0].image_urls, carouselSlides);
  assert.equal(draftCopies[0].caption, "Conflicting caption from the second tab");
  assert.deepEqual(companyDraft.image_urls, savedOrder);
  draftCopies.length = 0;
  await otherTab.close();
  console.log("PASS browser: format round trip, discard confirmation, and two-tab conflict with both versions preserved");

  await page.getByRole("button", { name: "Move to trash" }).click();
  await page.getByText("This workspace has no posts yet.").waitFor();
  await page.getByTestId("nav-trash").click();
  await page.getByTestId("workspace-trash-page").waitFor();
  await page.getByText("SimulaGol updated draft", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await page.getByText("This workspace's trash is empty.").waitFor();
  await page.getByTestId("nav-posts").click();
  await page.getByText("SimulaGol updated draft", { exact: true }).waitFor();
  assert.equal(legacyWorkspaceRequests, 0);

  await page.getByTestId("nav-settings").click();
  await page.waitForURL("**/settings");
  await page.getByTestId("workspace-settings-page").waitFor();
  await page.locator("#workspace-settings-website").fill("https://simulagol.example.invalid");
  await Promise.all([
    page.waitForResponse(res => res.url().endsWith("/" + company.id + "/settings") && res.request().method() === "PUT"),
    page.getByTestId("button-save-workspace-settings").click(),
  ]);
  assert.equal(saves, 1);
  await page.getByTestId("settings-nav-colors").press("Enter");
  await page.getByRole("button", { name: "Add color" }).waitFor();
  await page.getByTestId("settings-nav-style").press("Enter");
  await page.getByRole("textbox", { name: "Visual Style" }).waitFor();
  await page.getByTestId("settings-nav-logo").press("Enter");
  await page.getByLabel("Upload logo").setInputFiles({
    name: "company.gif", mimeType: "image/gif", buffer: Buffer.from(logoUrl.split(",")[1], "base64"),
  });
  await page.getByTestId("sidebar-brand-logo").waitFor();
  assert.equal(await page.getByTestId("sidebar-brand-logo").getAttribute("src"), "https://assets.example.invalid/company.png");
  await page.getByTestId("nav-integrations").click();
  await page.getByLabel("Zernio API Key", { exact: true }).fill("fixture-company-key");
  await page.getByRole("button", { name: "Find Zernio profiles" }).click();
  await page.getByRole("combobox", { name: "Zernio profile", exact: true }).click();
  await page.getByRole("option", { name: "SimulaGol profile" }).click();
  await page.getByRole("button", { name: "Save key", exact: true }).click();
  await page.getByText("simula.gol.fixture", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Connect Instagram" }).waitFor();
  await page.getByRole("button", { name: "Connect TikTok" }).waitFor();
  await page.getByText("simula.gol.videos", { exact: true }).waitFor();
  assert.equal(await page.getByLabel("Zernio API Key", { exact: true }).count(), 0);

  await page.goto(origin + "/workspace-settings");
  await page.waitForURL("**/settings");
  await page.getByTestId("workspace-settings-page").waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("settings-navigation-trigger").press("Enter");
  const mobileSettingsNav = page.getByTestId("settings-navigation-mobile");
  await mobileSettingsNav.waitFor();
  await page.waitForFunction(() => Boolean(document.activeElement?.closest('[data-testid="settings-navigation-mobile"]')));
  await page.keyboard.press("Escape");
  await mobileSettingsNav.waitFor({ state: "hidden" });
  await page.getByTestId("settings-navigation-trigger").press("Enter");
  await mobileSettingsNav.getByRole("link", { name: "Social", exact: true }).press("Enter");
  await mobileSettingsNav.waitFor({ state: "hidden" });
  await page.waitForURL("**/settings?tab=social");
  await page.getByRole("button", { name: "Connect Instagram", exact: true }).waitFor();
  await page.getByTestId("settings-navigation-trigger").press("Enter");
  await mobileSettingsNav.waitFor();
  await page.setViewportSize({ width: 1280, height: 900 });
  await mobileSettingsNav.waitFor({ state: "hidden" });
  await page.getByTestId("settings-navigation-desktop").waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileMenu = page.locator('[data-sidebar="sidebar"][data-mobile="true"]');
  await page.getByTestId("button-sidebar-toggle").click();
  await mobileMenu.waitFor();
  await page.getByTestId("nav-trash").click();
  await page.getByTestId("workspace-trash-page").waitFor();
  await mobileMenu.waitFor({ state: "hidden" });
  await page.getByTestId("button-sidebar-toggle").click();
  await mobileMenu.waitFor();
  await page.getByTestId("nav-new-draft").click();
  await mobileMenu.waitFor({ state: "hidden" });
  const newDraftDialog = page.getByRole("dialog", { name: "New draft" });
  await newDraftDialog.getByLabel("Caption", { exact: true }).fill("Mobile draft");
  page.once("dialog", dialog => dialog.accept());
  await newDraftDialog.getByRole("button", { name: "Cancel" }).click();
  await newDraftDialog.waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.goto(origin + "/admin/workspaces");
  await page.getByTestId("platform-company-simulagol").getByRole("button", { name: "Generation" }).click();
  const policy = page.getByRole("dialog", { name: "SimulaGol" });
  await policy.getByLabel("Platform API requests per month").fill("5");
  await policy.getByRole("button", { name: "Save changes" }).click();
  await policy.getByText("Workspace settings saved.").waitFor();
  await page.goto(origin + "/dashboard");
  await page.getByTestId("nav-new-draft").click();
  const generationDialog = page.getByRole("dialog", { name: "Generate post" });
  await generationDialog.getByLabel("What should this post say?").fill("SimulaGol club launch");
  assert.equal(await generationDialog.getByLabel("Generation source", { exact: true }).count(), 0);
  await generationDialog.getByRole("button", { name: "Generate post", exact: true }).click();
  await generationDialog.waitFor({ state: "hidden" });
  const generatedCard = page.getByTestId("workspace-post-" + generatedPostId);
  await generatedCard.getByText("SimulaGol generated launch").waitFor();
  await generatedCard.getByRole("button", { name: "Publish now" }).click();
  const publishing = page.getByRole("dialog", { name: "Publish now" });
  const tiktokNote = publishing.getByText("On TikTok this is published for everyone", { exact: false });
  await publishing.getByRole("checkbox", { name: /simula\.gol\.videos/ }).check();
  await tiktokNote.waitFor();
  await publishing.getByRole("checkbox", { name: /simula\.gol\.videos/ }).uncheck();
  await tiktokNote.waitFor({ state: "hidden" });
  await publishing.getByRole("checkbox", { name: /simula\.gol\.fixture/ }).check();
  await publishing.getByRole("button", { name: "Publish now" }).click();
  await generatedCard.getByText("Submitted to Zernio").waitFor();
  await generatedCard.getByRole("button", { name: "Refresh status" }).click();
  await generatedCard.getByText("Published", { exact: true }).waitFor();
  await page.getByTestId("nav-autopilot").click();
  await page.getByRole("button", { name: "New track" }).click();
  const trackDialog = page.getByRole("dialog", { name: "New track" });
  await trackDialog.getByLabel("Track name").fill("SimulaGol news");
  await trackDialog.getByLabel("Creative brief").fill("Generate illustrated fixture announcements");
  await trackDialog.getByRole("checkbox", { name: /simula\.gol\.fixture/ }).check();
  await trackDialog.getByRole("switch", { name: "Activate track" }).check();
  await trackDialog.getByRole("button", { name: "Save track" }).click();
  await page.getByText("Scheduled company caption").waitFor();
  await page.getByRole("button", { name: "Review post" }).click();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByText("Approved", { exact: true }).waitFor();

  companyRole = "viewer";
  await page.goto(origin + "/settings?tab=social");
  await page.getByText("Workspace owners and managers can configure Zernio.").waitFor();
  await page.goto(origin + "/trash");
  await page.getByTestId("workspace-trash-page").waitFor();
  assert.equal(await page.getByTestId("nav-new-draft").count(), 0);
  await page.getByTestId("nav-posts").click();
  await page.getByRole("button", { name: "View draft" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Move to trash" }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Edit draft" }).count(), 0);
  companyRole = "owner";

  await page.goto(origin + "/settings");
  await page.locator("#workspace-settings-website").waitFor();
  assert.equal(await page.locator("#workspace-settings-website").inputValue(), "https://simulagol.example.invalid");
  await page.goto(origin + "/workspaces");
  await page.waitForURL("**/dashboard");
  await page.getByText("SimulaGol updated draft", { exact: true }).waitFor();
  assert.equal(await page.getByTestId("platform-companies").count(), 0);
  assert.equal(legacyWorkspaceRequests, 0);
  companyAvailable = false;
  await page.goto(origin + "/trash");
  await page.getByRole("alert").filter({ hasText: "Could not load workspaces." }).waitFor();
  assert.equal(await page.getByTestId("card-post-" + personalPostId).count(), 0);
  assert.equal(legacyWorkspaceRequests, 0);
  companyAvailable = true;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await page.getByTestId("workspace-trash-page").waitFor();
  await page.getByRole("button", { name: `Switch company: ${company.name}` }).getByText(company.name).click();
  await page.getByTestId("switch-workspace-personal-test").click();
  await page.getByTestId("card-post-" + personalPostId).waitFor();
  assert.equal(await page.getByText("SimulaGol updated draft", { exact: true }).count(), 0);
  assert.equal(await page.getByText("SimulaGol generated launch", { exact: true }).count(), 0);
  assert.equal(await page.getByTestId("workspace-settings-page").count(), 0);
  console.log("PASS browser: workspace switching, drafts, trash, settings, Zernio, generation, publication, Autopilot review, and mobile navigation");

  const byId = id => page.getByTestId(id);
  const closeCreator = () => byId("dialog-post-creator").getByRole("button", { name: "Close", exact: true }).click();
  await checkWidth("gallery");
  await byId("nav-new-post").click();
  await byId("button-step-next").click();
  await byId("input-reference").fill("Keep my work");
  await checkWidth("creator");
  await closeCreator();
  await byId("dialog-post-creator").waitFor({ state: "hidden" });
  await byId("nav-new-post").click();
  await byId("draft-continue").waitFor();
  await closeCreator();
  await byId("dialog-post-creator").waitFor({ state: "hidden" });
  await byId("nav-new-post").click();
  await byId("draft-continue").click();
  assert.equal(await byId("input-reference").inputValue(), "Keep my work");
  await closeCreator();
  await byId("dialog-post-creator").waitFor({ state: "hidden" });
  await byId("button-quick-remake-" + personalPostId).click();
  await byId("button-confirm-quick-remake").click();
  const viewer = byId("dialog-post-viewer");
  await viewer.getByText("Updated caption", { exact: true }).waitFor();
  assert.equal(edits.length, 1);
  assert.equal(edits[0].version_id, trackId);
  assert.equal(edits[0].content_language, "pt");
  await checkWidth("viewer");
  await byId("button-open-edit-dialog").click();
  await byId("button-edit-step-next").click();
  await byId("button-edit-step-next").click();
  await byId("button-generate-edit").click();
  await byId("edit-goal-text").waitFor();
  assert.equal(edits.length, 1);
  await byId("dialog-post-edit").getByRole("button", { name: "Close", exact: true }).click();
  await byId("edit-goal-text").waitFor({ state: "hidden" });
  await viewer.getByRole("button", { name: "Previous version" }).click();
  await byId("button-open-social-publish").click();
  assert.equal(await byId("textarea-social-caption").inputValue(), "Updated caption");
  await byId("checkbox-social-account-" + personal.id).click();
  await byId("social-timing-schedule").click();
  await byId("input-social-scheduled-for").fill("2020-01-01T10:00");
  await byId("button-submit-social-publish").click();
  await page.getByText("Choose a time more than one minute from now.", { exact: true }).first().waitFor();
  assert.equal(publications.length, 0);
  await checkWidth("publication");
  await byId("social-timing-now").click();
  await Promise.all([
    page.waitForResponse(res => res.url().endsWith("/api/social/publish")),
    byId("button-submit-social-publish").click(),
  ]);
  await byId("button-cancel-social-publish").filter({ hasText: "Close" }).waitFor();
  assert.equal(publications.length, 1);
  assert.equal(publications[0].version_id, trackId);
  assert.deepEqual(publications[0].expected_media, [logoUrl]);
  assert.equal(await byId("button-submit-social-publish").isDisabled(), true);
  console.log("PASS browser: draft restoration, gallery SSE remake, language, caption and publication of an older version with numbering gaps");
  await byId("button-cancel-social-publish").click();
  isAdmin = false;
  failProfile = true;
  await page.goto(origin + "/billing?success=1&session_id=cs_test_fixture");
  await page.getByRole("button", { name: "Retry", exact: true }).first().waitFor();
  assert.equal(checkoutChecks, 0);
  failProfile = false;
  await page.getByRole("button", { name: "Retry", exact: true }).first().click();
  await page.getByText("Waiting for payment confirmation. Do not pay again.").waitFor();
  assert.ok(await page.getByRole("button", { name: "Upgrade to Core" }).isDisabled());
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await page.getByText("Checkout confirmed. Your account has been updated.").waitFor();
  await page.waitForURL(origin + "/billing");
  await checkWidth("billing");
  await page.goto(origin + "/billing?success=1");
  await page.getByText("Could not verify checkout. Check your balance before paying again.").waitFor();
  assert.equal(checkoutChecks, 2);
  await page.goto(origin + "/billing?canceled=1");
  await page.getByText("Checkout canceled.").waitFor();
  paymentsEnabled = false;
  await page.goto(origin + "/billing");
  await page.getByText("Current plan", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Upgrade to Core" }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Purchase credit pack" }).count(), 0);
  assert.deepEqual(errors, []);
  console.log("PASS browser: empty edit, invalid schedule, profile recovery, checkout confirmation, missing receipt, cancellation and 5 views at 17 widths");
  companyAvailable = true;
  offeredInvitations = invitationReceipts;
  const selectionKey = "xareable_active_workspace_id:" + user.id;
  const dismissalsKey = "xareable_dismissed_invitations:" + user.id;
  await page.evaluate(({ selectionKey, personal }) => localStorage.setItem(selectionKey, personal.id), { selectionKey, personal });
  await page.goto(origin + "/dashboard");
  const invitationsBanner = byId("workspace-invitation-banner");
  await invitationsBanner.getByRole("button", { name: company.name, exact: true }).waitFor();
  await byId("card-post-" + personalPostId).waitFor();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), selectionKey), personal.id);
  await invitationsBanner.getByRole("button", { name: "Keep my current workspace" }).click();
  await invitationsBanner.waitFor({ state: "hidden" });

  await page.evaluate(({ selectionKey, dismissalsKey }) => {
    localStorage.removeItem(selectionKey);
    localStorage.removeItem(dismissalsKey);
  }, { selectionKey, dismissalsKey });
  invitationFailure = true;
  brandConfigured = false;
  await page.goto(origin + "/dashboard");
  const choice = byId("workspace-invitation-choice");
  await choice.getByText("Could not check company invitations.").waitFor();
  invitationFailure = false;
  await choice.getByRole("button", { name: "Retry", exact: true }).click();
  await choice.getByRole("button", { name: company.name, exact: true }).waitFor();
  await choice.getByRole("button", { name: invitedCompany.name, exact: true }).waitFor();
  await checkWidth("first-time invitation choices");
  await choice.getByRole("button", { name: company.name, exact: true }).click();
  await byId("workspace-posts-page").waitFor();
  await invitationsBanner.getByRole("button", { name: invitedCompany.name, exact: true }).waitFor();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), selectionKey), company.id);
  assert.deepEqual(errors, []);
  console.log("PASS browser: existing selection preserved, first invitee sees both companies, failed acceptance can retry");

  await page.evaluate(({ selectionKey, dismissalsKey }) => {
    localStorage.removeItem(selectionKey);
    localStorage.removeItem(dismissalsKey);
  }, { selectionKey, dismissalsKey });
  offeredInvitations = [];
  brandConfigured = true;
  identityPilot = true;
  await page.goto(origin + "/");
  await byId("hero-cta").click();
  await byId("input-identity-phone").waitFor();
  await byId("auth-dialog").getByText(/Already have an account/).waitFor();
  await byId("auth-dialog").getByText("Need help getting back in?").click();
  await byId("auth-dialog").getByRole("link", { name: "Recover your Google account" }).waitFor();
  await byId("auth-dialog").getByText("Need help getting back in?").click();
  assert.equal(await byId("auth-dialog").locator('input[type=password], [role=tab]').count(), 0);
  await checkWidth("home sign-in popup");
  await byId("button-identity-google").click();
  await page.evaluate(() => window.finishGoogle(false));
  await byId("identity-error").waitFor();
  assert.equal(identityExchanges, 0);
  await byId("button-identity-google").click();
  await page.evaluate(() => window.finishGoogle(true));
  await byId("card-post-" + personalPostId).waitFor();
  assert.equal(identityExchanges, 1);
  assert.equal(await byId("auth-dialog").count(), 0);
  assert.deepEqual(errors, []);
  console.log("PASS browser: home Start, single Google/SMS popup at 17 widths, Google cancellation and successful simulated sign-in");
} finally {
  await browser?.close();
}
