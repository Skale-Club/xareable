import assert from "node:assert/strict";
import { createReadStream, existsSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.XAREABLE_PLAYWRIGHT_MODULE || "playwright");
const dist = resolve(fileURLToPath(new URL("../dist/public/", import.meta.url)));
const types = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml" };
const app = resolve(dist, "_app.html");
assert.ok(existsSync(app), "Build Xareable before running the browser smoke test.");
const server = createServer((req, res) => {
  const file = resolve(dist, "." + new URL(req.url, "http://localhost").pathname);
  if (!file.startsWith(dist + sep) || !extname(file)) {
    res.setHeader("Content-Type", types[".html"]);
    createReadStream(app).pipe(res);
    return;
  }
  if (!existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader("Content-Type", types[extname(file)] || "application/octet-stream");
  createReadStream(file).pipe(res);
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:" + server.address().port;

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
let created = false;
let saves = 0;
let companyDraft = null;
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
        return json([{ id: user.id, email: user.email, is_admin: true, is_affiliate: false }]);
      }
      if (url.pathname === "/rest/v1/brands") {
        return json([{ id: personal.id, user_id: user.id, company_name: personal.name, company_type: "Studio", mood: "clean", logo_url: logoUrl }]);
      }
      if (url.pathname === "/rest/v1/posts") {
        assert.equal(url.searchParams.get("user_id"), "eq." + user.id);
        if (req.method() === "HEAD") {
          return route.fulfill({ status: 200, headers: { "Content-Range": "0-0/1", "Access-Control-Allow-Origin": origin,
            "Access-Control-Expose-Headers": "content-range" } });
        }
        return json([{ id: personalPostId, created_at: "2026-01-01T00:00:00Z", content_type: "image", caption: "Existing Studio post" }]);
      }
      return json([]);
    }

    if (url.origin === "https://assets.example.invalid" && req.method() === "GET") {
      return route.fulfill({ status: 200, contentType: "image/gif", body: Buffer.from(logoUrl.split(",")[1], "base64") });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/config") {
      return json({ supabaseUrl: mockSupabase, supabaseAnonKey: "fixture-anon-key" });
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
      return json({ workspaces: created && companyAvailable ? [personal, { ...company, role: companyRole, logo_url: companyLogo }] : [personal],
        schemaReady: true, isPlatformAdmin: true, canCreateCompany: true });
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
    if (url.pathname === "/api/workspaces/accept-invites") return json({ accepted: 0 });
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
        assert.equal(companyDraft, null);
        companyDraft = { ...req.postDataJSON(), created_at: "2026-01-01T00:00:00Z" };
        return route.fulfill({ status: 201, json: companyDraft });
      }
      const shown = companyDraft && companyDraftTrashed === (url.searchParams.get("view") === "trash");
      const posts = shown ? [companyDraft] : [];
      if (generated && url.searchParams.get("view") === "active") posts.unshift(generated);
      return json({ posts, totalCount: posts.length });
    }
    if (companyDraft && url.pathname === postsPath + "/" + companyDraft.id + "/trash" && req.method() === "PATCH") {
      const { trashed } = req.postDataJSON();
      assert.equal(typeof trashed, "boolean");
      companyDraftTrashed = trashed;
      return route.fulfill({ status: 204 });
    }
    if (companyDraft && url.pathname === postsPath + "/" + companyDraft.id && req.method() === "PUT") {
      companyDraft = { ...companyDraft, ...req.postDataJSON() };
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
    return route.continue();
  });

  const page = await context.newPage();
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
  await generatedCard.getByText("Awaiting Zernio confirmation").waitFor();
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
} finally {
  await browser?.close();
  await new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
}
