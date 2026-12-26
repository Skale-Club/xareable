# Company workspace provisioning

One Xareable login can belong to multiple companies. The company picker lists the signed-in user's memberships and remembers its selection for that user. An approved platform administrator can create a company and assign ownership to an existing, email-confirmed account. Creation and ownership are atomic. Entering the platform directory does not create a membership.

Selecting a workspace opens its posts. A company has its own draft gallery, brand settings, generation sources, Zernio profile, and Autopilot tracks. Members can view its posts. Owners, managers, and creators can create drafts and publish. Owners and managers edit settings and schedules.

The company sidebar offers a post creation action, Posts, Autopilot, Trash, Settings, and Integrations. The post creation action opens generation when a source is available. Members with draft editing permission can move drafts to Trash and restore them. The mobile sidebar closes on navigation. If the selected workspace cannot be loaded, the page offers a retry or an explicit return to the personal workspace.

Company Settings has Info, Colors, Logo, Style, and Social tabs. The Integrations shortcut opens Social directly. An owner or manager enters a Zernio API key, selects a profile, and can view its social accounts or open the Instagram, Facebook and TikTok connection flows. The app stores the key encrypted for the company and rejects a profile assigned to a different workspace. Saving the key does not publish posts or start Autopilot.

## Company content workflow

A platform administrator can allow a company-owned OpenRouter key and set a monthly limit for the platform key in Settings → Generation. Zero disables platform generation. The limit counts reserved requests, including failures that may have consumed provider usage. Workspace managers save or remove their own key. Generation uses the selected source and the company's language, style, colors and optional logo to save an image and caption as a draft.

Company draft editors can upload a single image or 2 to 10 distinct images for a carousel. The first slide is the cover. Editors can add, remove and reorder images before saving. The publication dialog previews each slide. Drafts submitted through the workspace MCP use the same ordered media fields.

Members with publishing access choose one or more connected Instagram, Facebook or TikTok accounts. TikTok takes feed images (as a photo post) and reels, never stories; the post is public with comments, duets and stitches allowed, and the publish dialog says so. A reel's cover is sent as the TikTok cover too. A TikTok post cannot be deleted through the API, and Business accounts take at most 15 videos and 15 photo posts in 24 hours. The server verifies the accounts against the company's Zernio profile, reserves a submission, and sends every image in order. After an ambiguous carousel submission, Refresh status checks the existing receipt in the original Zernio profile without creating another publication.

Autopilot supports multiple tracks with daily or weekly local times and an approval setting. Approval tracks generate up to 12 hours ahead. Automatic tracks generate at the slot. The sweep verifies the workspace manager, the active track revision and its Zernio profile before handing a post to Zernio. It marks stale slots without publishing them late. Tracking and review never use the personal workspace.

Company generation creates single-image drafts. Personal posts and billing use separate account-level data. The hosted ChatGPT plan authorization flow excludes the image generation tool.

## Create or verify SimulaGol

Use **Add or manage companies** in the workspace selector to open the platform administration directory. Choose **New company**, enter SimulaGol, choose Portuguese and America/Sao_Paulo, and supply the verified Xareable sign-in as the owner account. The operation reuses that person and does not send an invitation email. Repeating the same slug and owner returns the existing company. A slug owned by a different account returns a conflict. The owner can then select the existing Skale Club workspace or the SimulaGol workspace with the same login.

## Validate the migration

Run `npm test` and `npm run check -- --incremental false`. CI runs both, including tests for direct navigation, active and trashed posts, forbidden cross-workspace access, and view-only permissions. Point `XAREABLE_PGLITE_MODULE` at an installed copy of `@electric-sql/pglite`, then run `node scripts/test-workspace-provisioning.mjs`. It verifies ownership, provisioning retries and conflicts, settings isolation, last-owner protection, and company post visibility and write permissions.

Apply the four migrations in this order in one transaction and record their versions in the migration ledger. The early historical migrations previously existed only in an unreleased branch. Applying them together with the provisioning hardening avoids exposing the intermediate policy state.

1. `20261115000000_workspace_foundation.sql`
2. `20261117000000_workspace_platform_admin.sql`
3. `20261209003000_workspace_provisioning.sql`
4. `20261209004000_workspace_brand_settings.sql`

After the four foundation migrations are recorded, apply `20261209005000_workspace_posts.sql` with the standard migration operator. This creates an empty table protected by workspace membership, without moving or copying any personal posts or activating the SimulaGol editorial queue.

Apply `20261209006000_workspace_post_trash.sql` before deploying the company sidebar. It adds reversible trash to company drafts. Existing company drafts remain visible in Posts.

Apply `20261209007000_workspace_zernio_settings.sql` and `20261209008000_workspace_logos.sql` before publishing the company settings changes. The Zernio connection requires the deployment's existing `CREDENTIALS_ENCRYPTION_KEY` and an `APP_URL` for the OAuth return. The deployment does not seed any social credentials.

Apply `20261209009000_workspace_publications.sql`, `20261209010000_workspace_generation.sql`, and `20261209011000_workspace_autopilot.sql` before deploying the company content workflow. New companies default to generation disabled. A platform administrator must configure the appropriate access. The existing Autopilot trigger runs the company sweep and records company counters alongside the personal results.

Apply 20261210001000_workspace_carousels.sql before 20261210002000_workspace_mcp_carousels.sql to add ordered images and the corresponding MCP draft operations. Older drafts keep their original cover.

The offline browser smoke test is available after building. Set `XAREABLE_PLAYWRIGHT_MODULE` to an installed Playwright package and run `node scripts/test-workspace-browser.mjs`. Set `XAREABLE_CHROME_PATH` if using a local Chrome executable. It verifies the admin directory, workspace switching, settings, drafts, generation, Zernio publication status, Autopilot review, and mobile navigation. The service responses in this test are simulated. The Express and PGlite checks exercise the authorization boundaries, provider request payloads, and atomic reservations separately.

For the initial rollout, verify the production project and take a backup before the transaction. Review the ledger and the scenario in an isolated database. The operator script scripts/apply-workspace-foundation.cjs supports a read-only --check and an explicit --apply. It uses the deployed DATABASE_URL and SUPABASE_URL, validates XAREABLE_EXPECTED_SUPABASE_PROJECT, and requires WORKSPACE_OWNER_EMAIL. Apply additionally takes WORKSPACE_ACTOR_EMAIL, WORKSPACE_NAME, WORKSPACE_SLUG, WORKSPACE_LANGUAGE, and WORKSPACE_TIMEZONE. Supply them in the process environment and keep deployment credentials out of command output. The apply transaction verifies both the company ownership and the existing personal workspace before committing. If application rollback is required, use the previous release and retain the additive tables and company data for recovery.
