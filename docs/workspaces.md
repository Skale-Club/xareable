# Company workspace provisioning

One Xareable login can belong to multiple companies. The company picker lists the signed-in user's memberships and remembers its selection for that user. An approved platform administrator can create a company and assign ownership to an existing, email-confirmed account. Creation and ownership are atomic. Entering the platform directory does not create a membership.

Selecting a workspace opens its posts. The existing personal workspace retains its original content and settings. A company has its own draft posts and general and brand settings. Members can view its drafts, and owners, managers, and creators can create and edit them. Company settings are editable by owners and managers. Company AI generation and social publishing require separate integrations.

The company sidebar offers New draft, Posts, Autopilot, Trash, and Settings. Members with draft editing permission can open the editor from the sidebar, move drafts to Trash, and restore them. The mobile sidebar closes on navigation. If the selected workspace cannot be loaded, the page offers a retry or an explicit return to the personal workspace. The company Autopilot page shows its availability independently of the personal workspace.

Company Settings has Info, Colors, Logo, Style, and Social tabs. The Integrations shortcut opens Social directly. An owner or manager enters a Zernio API key, selects a profile, and can view its social accounts or open the Instagram and Facebook connection flows. The app stores the key encrypted for the company and rejects a profile assigned to a different workspace. Saving the key does not publish posts or start Autopilot.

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

The offline browser smoke test is available after building. Set `XAREABLE_PLAYWRIGHT_MODULE` to an installed Playwright package and run `node scripts/test-workspace-browser.mjs`. Set `XAREABLE_CHROME_PATH` if using a local Chrome executable. It verifies the admin directory, workspace landing pages, isolated posts and settings, draft creation and editing, and legacy route handling. All backend requests are simulated.

For the initial rollout, verify the production project and take a backup before the transaction. Review the ledger and the scenario in an isolated database. The operator script scripts/apply-workspace-foundation.cjs supports a read-only --check and an explicit --apply. It uses the deployed DATABASE_URL and SUPABASE_URL, validates XAREABLE_EXPECTED_SUPABASE_PROJECT, and requires WORKSPACE_OWNER_EMAIL. Apply additionally takes WORKSPACE_ACTOR_EMAIL, WORKSPACE_NAME, WORKSPACE_SLUG, WORKSPACE_LANGUAGE, and WORKSPACE_TIMEZONE. Supply them in the process environment and keep deployment credentials out of command output. The apply transaction verifies both the company ownership and the existing personal workspace before committing. If application rollback is required, use the previous release and retain the additive tables and company data for recovery.
