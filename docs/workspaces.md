# Company workspace provisioning

One Xareable login can belong to multiple companies. The company picker lists the signed-in user's memberships and remembers its selection for that user. An approved platform administrator can create a company and assign ownership to an existing, email-confirmed account. Creation and ownership are atomic. Entering the platform directory does not create a membership.

Existing data remains in its original personal workspace. A new company starts with independent general and brand settings. Company name, language, time zone, website, business category, palette, and style notes are editable by its owners and managers. Company members can view them. The personal generation, posts, social connection, and publishing paths are not enabled in company mode while their data remains user-owned. The SimulaGol editorial queue is a separate integration and this rollout does not activate it.

## Create or verify SimulaGol

In Workspaces, use **New company** as a platform administrator. Enter SimulaGol, choose Portuguese and America/Sao_Paulo, and supply the verified Xareable sign-in as the owner account. The operation reuses that person and does not send an invitation email. Repeating the same slug and owner returns the existing company. A slug owned by a different account returns a conflict. The owner can then select both the existing personal workspace and the new SimulaGol workspace with the same login.

## Validate the migration

Run `npm test` and `npm run check -- --incremental false`. The database test executes the four migrations in PostgreSQL in memory. Point `XAREABLE_PGLITE_MODULE` at an installed copy of `@electric-sql/pglite`, then run `node scripts/test-workspace-provisioning.mjs`. It verifies two workspaces for one identity, service-only provisioning, email verification, repeat and conflict handling, company settings isolation, last-owner protection, and preserved legacy data.

Apply the four migrations in this order in one transaction and record their versions in the migration ledger. The early historical migrations previously existed only in an unreleased branch. Applying them together with the provisioning hardening avoids exposing the intermediate policy state.

1. `20261115000000_workspace_foundation.sql`
2. `20261117000000_workspace_platform_admin.sql`
3. `20261209003000_workspace_provisioning.sql`
4. `20261209004000_workspace_brand_settings.sql`

The offline browser smoke test is available after building. Set XAREABLE_PLAYWRIGHT_MODULE to an installed Playwright package and XAREABLE_CHROME_PATH to a local Chrome executable, then run node scripts/test-workspace-browser.mjs. It verifies creation, switching without login, saved company settings, and a direct legacy URL staying in its proper context. All backend requests are simulated.

For the initial rollout, verify the production project and take a backup before the transaction. Review the ledger and the scenario in an isolated database. The operator script scripts/apply-workspace-foundation.cjs supports a read-only --check and an explicit --apply. It uses the deployed DATABASE_URL and SUPABASE_URL, validates XAREABLE_EXPECTED_SUPABASE_PROJECT, and requires WORKSPACE_OWNER_EMAIL. Apply additionally takes WORKSPACE_ACTOR_EMAIL, WORKSPACE_NAME, WORKSPACE_SLUG, WORKSPACE_LANGUAGE, and WORKSPACE_TIMEZONE. Supply them in the process environment and keep deployment credentials out of command output. The apply transaction verifies both the company ownership and the existing personal workspace before committing. If application rollback is required, use the previous release and retain the additive tables and company data for recovery.
