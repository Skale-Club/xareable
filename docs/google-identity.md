# Sign-in with phone or Google

One path: a person proves a phone number (SMS code) or a Google account. The first time creates the
account, the next times open it. There is no password, no sign-up form and no email link.

It is behind a switch. `AUTH_PROVIDER=google` turns it on; without it the app keeps the Supabase login
and nothing described here runs.

## How it works

1. The browser asks Google Identity Platform to verify the phone or Google account.
2. `POST /api/auth/identity` checks Google's signed proof (project, signature, at most 5 minutes old).
3. `identity_resolve` finds the account; if there is none, the server creates it.
4. The server opens its own session: an HttpOnly cookie, 30 days, renewed while in use, at most 90.
5. `GET /api/auth/session` exchanges the cookie for a 15-minute data token, kept only in memory. The
   data API accepts it, so row-level security works as before.

`auth.users` stays the account record: ids, foreign keys, policies and signup triggers are unchanged.
`createServerSupabase(token).auth.getUser()` checks the token and the live session, so existing routes
need no change and signing out works at once.

## Which account opens

| Proof | Opens |
|---|---|
| Phone | The account whose current, confirmed number it is |
| Google | The account already linked, or the one with the same confirmed email |
| Neither exists | A new account |

- Someone who used an email and password enters with a Google account of that same email, then can add
  a phone in Settings. Entering first with the phone creates a separate account.
- A number that is no longer the account's current number opens nothing there.
- An unconfirmed email never matches: `account_recovery_required`.
- Settings adds the other method. Changing an existing phone needs a sign-in from the last 5 minutes
  and ends the other sessions.
- Company invites go to an email, so a phone-only person must add Google first.

## Configuration

| Variable | Value |
|---|---|
| `AUTH_PROVIDER` | `google` |
| `GOOGLE_AUTH_PROJECT_ID`, `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN` | The Google Identity project (public values) |
| `XAREABLE_DATA_JWT_SECRET` | Shared only by the app and its private PostgREST. Secret |

With the switch on and a value missing, the server refuses to start. The site's domain must be in the
project's authorized domains.

In production `FIREBASE_AUTH_DOMAIN` is the site itself (`xareable.com`). The server then serves
Google's helper pages `/__/auth/*` and `/__/firebase/*` from its own origin
(`server/lib/firebase-auth-proxy.ts`), so the Google window returns to the site. This keeps sign-in
working where the popup opens as a separate tab or third-party storage is blocked (embedded and in-app
browsers). It needs `https://xareable.com/__/auth/handler` among the authorized redirect URIs of the
OAuth client used by the Google provider. The preview keeps `skaleclub.firebaseapp.com`, because the
preview gateway only routes `/xareable/*`.

If the popup is blocked anyway, the sign-in window falls back to a full-page redirect to Google and
finishes when the page comes back. Adding Google in Settings keeps the popup.

## Private production database

With `XAREABLE_PRIVATE_REST=true`, the server SDK speaks to `http://xareable-postgrest:3000`
through a fetch adapter. The three `SUPABASE_*` SDK settings then hold the private URL and two
locally signed role tokens. The browser receives only the site origin and anonymous token. The
same-origin REST route checks the live session, strips cookies, and forwards only JSON data
requests to the public schema. PostgreSQL enforces the existing row and column permissions.
`DATABASE_URL` is the restricted account role, never the database owner. It can read only selected
account fields. The separate service token handles app data. Keep R2 fully configured.

Use the original Google address on first sign-in. A verified phone can be added from Settings.
Never infer a phone from billing, Google profile data, or an administrator's email. Phone-first
sign-in with an unknown number creates a separate account. An unconfirmed address requires
recovery. Existing Supabase sessions do not carry over.

## Release and recovery

1. Use a private Coolify PostgreSQL 17 database, no published ports. The app, database and
   PostgREST share the internal Docker network. Keep PostgREST off the public proxy.
2. On the Coolify host the root-only directory `/root/xareable-move` holds the migration and
   recovery tools. The source is read using the session pooler and a read-only connection.
   Include public, the migration ledger, and auth.users with its four triggers and auth helpers.
   Exclude provider sessions, other auth tables and provider-specific ACLs. Restore to a fresh
   database. Compare content fingerprints, RLS, column permissions and function execution rights.
3. Use a separate rehearsal JWT secret. Bundle `tests/private-rehearsal.ts` with esbuild for Node
   (external packages) and run inside the app image only against the disposable rehearsal DB.
   This simulates verified claims. Check the provider separately. Set `XAREABLE_DISABLE_JOBS=true`
   on throwaway production-image tests to avoid billing, publication and cleanup.
4. Preserve a pre-cutover dump and the old settings. Stop writes for the final copy. Restore and
   compare before changing the app configuration. Do not start two schedulers. Verify
   `/api/health/ready` (database and accounts), `/api/config`, the Google handler, unauthenticated
   session, and access denial before reopening. Browser sign-in still needs a real Google or SMS proof.
5. Before admitting writes, revert by restoring the old URL, role keys and database connection,
   disabling both identity and private REST together, and restarting the old app. After new writes,
   stop writers and reconcile the two stores first. Never reset the new database to an old dump.
   Keep the original storage bucket during the rollback window.
6. Backups use client-side authenticated encryption and R2 customer-provided encryption keys.
   Recovery requires the protected key in the root-only directory or its Windows DPAPI copy under
   LocalAppData/SkaleClub/Backups. Test recovery in a fresh database. Never log tokens or dump data.

Checks: `npm run check`, `npm test`, and the isolated rehearsal above.
