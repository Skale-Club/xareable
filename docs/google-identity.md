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
| `XAREABLE_DATA_JWT_SECRET` | The JWT secret of the Supabase data API. Secret |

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

## Before production

1. Apply both `20261227*` migrations.
2. Tell current users to enter with Google using the same email. Check which accounts have an
   unconfirmed or shared email.
3. Give the owner's super admin account (the one with the owner's Google email) his phone number,
   confirmed, through the Supabase admin API (`phone` and `phone_confirm: true`). Check first that no other
   account has that number. Without it, his first SMS sign-in creates a separate, empty account.
4. Turn the switch on. Everyone signs in again once.
5. To go back, remove `AUTH_PROVIDER`. Accounts created by phone cannot use the old login.

Tests: `npm run test:google-identity`.
