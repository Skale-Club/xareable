# AI Agent Guidelines - Xareable

<!-- journal-protocol:v1 -->
## Journal (mandatory)

This app's history (what it does, how each part was built, decisions and releases) lives in its Notion Journal. It replaces the old GSD/PAUL planning flow; `.planning/` and `.paul/`, if present, are a read-only legacy archive.

- Journal hub: https://app.notion.com/p/411b7a68612181549d94de34285c8e2f
- Journal Entries data source: collection://8975533a-34ff-4439-a7e3-de89bdb2ed68
- Latest view: view://411b7a68-6121-8187-bee5-000c6b2dd08f
- Entry prefix: XAR
- Rules (they win on any conflict): https://app.notion.com/p/411b7a68612181b3ac36f4ce2b2c3850 (skill: `app-journal`)

**Start of session:** fetch the hub and read Identity and Current State; list the latest 20 entries with Notion query-data-sources in `view` mode on the Latest view above (`page_size` 20; view mode has no plan quota) and read only titles and summaries; use `rows` mode with a filter only to narrow down (it has a plan quota); if a read fails, say so and continue from the code, never guess journal content; open only the entries you need; never read the whole database. Cross-check with the code: the code is the fact.

**End of every task that changed code, behavior, infrastructure or a decision:**
1. Create ONE entry in the data source above (one per logical unit of work, not per commit): `Title` = `YYYY-MM-DD — <imperative summary>`, `date:Date:start` (YYYY-MM-DD, with `date:Date:is_datetime` = 0), `Type`, `Area` (JSON array of existing options), `Status`, `Summary` (max 280 characters), `Agent`, `Model`, `Repo / Branch`, `Commits / PR`, `Tests` (what ran, or "Not run"), and `Decision ID` / `Decision Status` when a choice was made.
2. Body headings: Context · What changed · How it was built · Decisions and why · Tests and evidence · Not done / risks · Next.
3. If the app changed, rewrite the affected part of the hub's Current State. Read back what you wrote; never report a write you did not see.
4. Notion unavailable: append the full entry to `docs/journal/PENDING-NOTION.md` and tell the owner.

Journal records are in English. No secrets.
<!-- /journal-protocol -->

<!-- universal-rules:v1 -->
## Universal rules (read first)

Before working, read the owner's universal agent rules: `$HOME/Dev/skaleclub-apps/agents/RULES.md`
(GitHub: https://github.com/Skale-Club/skaleclub-apps/blob/main/agents/RULES.md).
They cover model routing (the session model plans and validates, cheaper models execute), machine awareness (Surface = light mode, `machine-check.ps1`), delivery estimates with no silent stalls, and the database, login, git and language decisions. Keep it light: they help, never block.
This file adds only what is specific to this repository.
<!-- /universal-rules -->

This document provides guidelines for AI agents working on this codebase.

## Project Overview

Xareable is an AI-powered social media content creation SaaS platform that generates branded social media posts using Google Gemini AI.

## Tech Stack

- **Frontend**: React 18 + Vite + TailwindCSS v3 + shadcn/ui (Radix primitives)
- **Routing**: `wouter` (client-side)
- **State/Data**: TanStack Query v5
- **Backend**: Express 5 API server + `tsx` runner
- **Database/Auth/Storage**: Private PostgreSQL with RLS and PostgREST on Coolify, Google Identity (Google or SMS), R2 for media
- **AI**: Google Gemini REST API (text: `gemini-2.5-flash`, image: `gemini-3.1-flash-image-preview`)
- **Validation**: Zod schemas in `shared/schema.ts`

## Development Commands

```bash
npm run dev        # Start development server (tsx server/index.ts)
npm run build      # Build for production (tsx script/build.ts)
npm run start      # Run production build
npm run check      # TypeScript type check
npm run db:push    # Push Drizzle schema changes
```

## Project Structure

```
client/src/
  lib/
    supabase.ts       - Supabase client singleton (fetches config from /api/config)
    auth.tsx          - Auth context (session, profile, brand state)
    queryClient.ts    - TanStack Query client with auth headers
    post-creator.tsx  - Post creator dialog state context
    post-viewer.tsx   - Post viewer dialog state context
    admin-mode.tsx    - Admin mode context
  pages/
    landing.tsx       - Public landing page
    settings.tsx      - Gemini API key management + brand settings
    onboarding.tsx    - Brand setup wizard (4 steps)
    posts.tsx         - Post history grid
    admin.tsx         - Admin dashboard
  components/
    app-sidebar.tsx   - Navigation sidebar
    post-creator-dialog.tsx  - Multi-step post creation wizard
    post-viewer-dialog.tsx   - Post preview and actions
    voice-input-button.tsx   - Audio transcription input
    ui/               - shadcn/ui components
server/
  index.ts           - Express app entry point
  routes.ts          - All API endpoints
  supabase.ts        - Server-side Supabase client factories
  storage.ts         - Storage helpers
  stripe.ts          - Stripe integration
  quota.ts           - Usage quota management
  seo/               - SEO utilities (sitemap, metadata)
shared/
  schema.ts          - Zod schemas + TypeScript types (single source of truth)
```

## Code Conventions

### TypeScript/React

- Use functional components with hooks
- Use Zod schemas for all API validation
- Path aliases: `@` → `client/src/`, `@shared` → `shared/`
- All auth tokens passed via `Authorization: Bearer <token>` header

### Styling

- Use TailwindCSS utility classes
- Build screens only from the shared kit in `client/src/components/ui` (`Page`, `PageHeader`, `Section`, `Panel`, `SettingsPanel`, `FormField`, `EmptyState`, `PostTile`...). Missing something? Add it to the kit, not to the screen. `npm run check:ui` enforces this
- Spacing comes from three steps: `label` (label to control), `field` (between fields), `group` (between groups). Groups always get visibly more room than fields
- Nothing scrolls sideways, at any width. After layout changes run `npm run ui:explorer:verify` (`docs/ui-explorer.md`)
- Signed-in pages always use the full width of the panel (`w-full p-4 sm:p-8`): no `max-w-*` or `mx-auto` on the page container
- Sober surfaces, color only as an accent: the menu, frame and panels are near-neutral darks. Never paint the menu, a page or a panel with the brand gradient
- Inside the app the brand gradient (violet, pink, orange) is only on `<Button variant="brand">`, the button that starts a post. Every other main button is the default (light on dark)
- The public pages have more color, by the owner's choice: brand buttons, `Highlight` on title words, `text-brand-*`, `bg-brand-*`, `glow-brand`, alternating bands and the light final card. The palette is the original one; do not change it. Texts and pictures of the landing belong to the owner
- `primary` (violet) is for small states: switches, progress, badges, selected options, links
- `XMark` is the X from the wordmark; small in the menu, large only on the landing while no picture is set in the admin. No oversized logo or giant headline inside the app
- Destructive buttons in lists are ghost icons; solid red is for the final confirmation only
- Titles use `page-title` or `section-title` (Gabarito, `font-display`); everything else is Inter
- Colors, radii and fonts come from the tokens in `client/src/index.css` and `tailwind.config.ts`
- Every visible text goes through `t()` with an entry in both `translations/pt.ts` and `translations/es.ts`
- Every flag comes from `CountryFlag` (`nucleo-flags`, https://nucleoapp.com/svg-flag-icons); phone fields use `PhoneInput`. No emoji flags

### API Patterns

- `createServerSupabase(token)` — user-scoped client (respects RLS)
- `createAdminSupabase()` — service role client (bypasses RLS, admin only)
- `requireAdmin()` helper checks `profiles.is_admin` before admin endpoints
- Zod `safeParse` used on all request bodies before processing

## Database Tables (PostgreSQL)

Development uses the home lab stack with fictional data, never the production project:
see `docs/local-dev-database.md` (`npm run db:dev:setup`). Scheduled jobs start only with
`NODE_ENV=production`.

- `profiles` — auto-created on signup via trigger; stores `api_key`, `is_admin`
- `brands` — company info, colors (1-4), mood, logo_url; one per user
- `posts` — generated content; image_url, caption, ai_prompt_used, status
- `post_versions` — edit history; version_number, image_url, edit_prompt
- `landing_content` — editable landing page copy (single row)
- `subscription_plans` — Stripe subscription plans
- `user_subscriptions` — User subscription state

## Environment Variables

```
SUPABASE_URL              - Internal PostgREST origin in private mode
SUPABASE_ANON_KEY         - Supabase anon/public key
SUPABASE_SERVICE_ROLE_KEY - Service role key (admin operations only)
STRIPE_SECRET_KEY         - Stripe API secret key
STRIPE_WEBHOOK_SECRET     - Stripe webhook signing secret
```

## Releases and recovery

Follow `docs/reliability-operations.md`. Only GitHub Actions requests deployment. Keep direct Coolify pushes disabled.
Keep Stripe off until the owner approves the commercial launch. Reconcile historical balances separately.

## Key Workflows

### Post Generation Flow

1. User fills out 5-step wizard in `post-creator-dialog.tsx`:
   - Step 1: Reference Material (images + text)
   - Step 2: Post Style (promo, info, clean, vibrant)
   - Step 3: Text on Image (with/without text)
   - Step 4: Logo Placement (include logo + 9-position selector)
   - Step 5: Format/Size (aspect ratio)
2. POST to `/api/generate` with all parameters
3. Server fetches user's brand + API key
4. Phase 1: Gemini text model generates headline, subtext, image_prompt, caption
5. Phase 2: Gemini image model generates PNG
6. Upload media to R2 after claiming the generation request
7. Checkpoint the result and commit the personal post, usage and applicable debit in one transaction
8. `post-viewer-dialog.tsx` displays result

### Auth Flow

With `AUTH_PROVIDER=google`, sign-in is phone or Google only, in one path: see `docs/google-identity.md`.
Without it:

1. The compatibility client is for legacy environments only. Production requires Google Identity.
2. Profile auto-created via DB trigger
3. No API key → redirect to `/settings`
4. No brand → redirect to `/onboarding`
5. Main app with sidebar navigation

## Common Tasks

### Adding a new field to post generation

1. Update `generateRequestSchema` in `shared/schema.ts`
2. Update `post-creator-dialog.tsx` to collect the new input
3. Update `handleGenerate` to send the new field
4. Update `/api/generate` in `server/routes.ts` to use the new field

### Adding a new API endpoint

1. Add route in `server/routes.ts`
2. Create Zod schema in `shared/schema.ts` for request/response
3. Use `createServerSupabase(token)` for user-scoped operations
4. Return proper HTTP status codes

### Adding a new page

1. Create component in `client/src/pages/`
2. Add route in `client/src/App.tsx`
3. Add navigation item in `client/src/components/app-sidebar.tsx` if needed

## Important Notes

- Never commit `.env` files or secrets
- Always validate user input with Zod schemas
- Use PostgreSQL RLS policies for data security
- Test with `npm run check` before committing

<!-- homelab-preview:v1 -->
## Preview for the owner (home lab)

On the home lab server, show this project at https://preview.skale.club/xareable/, never at a `localhost` address: the owner only has remote access. Run it on port 3310, under the path `/xareable`; port 3000 belongs to the shared gateway. Instructions: `/Workspace/Preview/README.md` on that server. Start it with `PORT=3310 PREVIEW_BASE=/xareable APP_URL=https://preview.skale.club npx tsx server/index.ts`.
<!-- /homelab-preview -->
