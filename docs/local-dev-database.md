# Local development database

Development never uses the production Supabase project. The database, sign-in, data API and file
storage run on the owner's home lab, with fictional data only.

## What runs

Stack folder on the home lab: `/DATA/AppData/dev-databases` (Docker Compose, network `opencode-browser`).

| Service | Purpose |
|---|---|
| `dev-postgres` | PostgreSQL 17, database `xareable_dev` (shared server, one database per app) |
| `dev-auth-xareable` | Sign-in (GoTrue) |
| `dev-rest-xareable` | Data API used by `supabase-js` (PostgREST), with the real row-level security |
| `dev-storage-xareable` | Bucket `user_assets`, files on the home lab disk |
| `dev-auth` | Gateway; `http://dev-auth:8003` answers for Xareable |

`supabase-js` works unchanged. The gateway is private, so in local mode the app serves
`/auth/v1`, `/rest/v1` and `/storage/v1` on its own origin and forwards them
(`server/lib/local-dev-stack.ts`). Local mode needs `NODE_ENV=development` and exactly that kind of
address, so production cannot enter it.

## Set up

The `.env` of the home lab checkout comes from `app-xareable.env` in the stack folder. It holds
development keys only. Never copy the production `.env` there.

```
npm run db:dev:setup              # create, or apply new migrations and complete the sample data
npm run db:dev:setup -- --reset   # empty the development database first
npm run dev                       # port 3000
```

The script refuses any address that is not the local stack.

Accounts, all with the password in `XAREABLE_DEV_SEED_PASSWORD`:

| Account | Shows |
|---|---|
| `admin@xareable.test` | Admin area, both sample companies (owner) |
| `creator@xareable.test` | Every post type and publication status, billing, Autopilot, Studio; company creator |
| `affiliate@xareable.test` | Affiliate dashboard; company manager |
| `referred@xareable.test` | Customer referred by the affiliate, brand without a logo |
| `viewer@xareable.test` | Company viewer, no brand |
| `newcomer@xareable.test` | First run |

## How the tables are built

`scripts/dev-db/baseline.sql` is the structure of production on 2026-12-21, without rows. The
numbered migrations cannot rebuild a database from zero, because the first tables predate them. The
setup registers the 97 migrations the baseline contains, then applies every newer file in
`supabase/migrations`. Test a new migration here before production.

Three of those 97 are registered by version alone, because their files are not in this branch yet:
`20261118000000`, `20261216000000`, `20261217000000`.

## What does not happen in development

- Scheduled jobs start only with `NODE_ENV=production`. They trash posts, bill and publish.
- There are no provider keys, so AI generation, payments, social publishing and marketing events are
  off. Screens that need them show their "not configured" state.
