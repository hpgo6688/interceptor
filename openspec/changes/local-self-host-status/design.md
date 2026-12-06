## Context

The product historically depends on Firebase Auth, Firestore, Realtime Database, Cloud Storage, Cloud Functions, Stripe/billing, GrowthBook, and BrowserStack OAuth. For local customization we introduced:

- `local-auth-server/` — Go service on `127.0.0.1:8787`
- `app/src/features/localAuth/` — username/password UI + JWT session
- `app/src/services/backend/` — HTTP adapters for docs / RTDB / files / functions
- Targeted UX bypasses: `/start` → `http://localhost:41237`, Premium limiters short-circuited

Cloud URLs remain in `app/.env`. BrowserStack OAuth helpers still exist on signup/login paths that are not `/start`. Extension `local.json` sets `WEB_URL` to localhost but `LANDING_PAGE_BASE_URL` still points at `https://beta.requestly.com`.

## Goals / Non-Goals

**Goals:**

- Record the architecture that is already in place for local auth and local data.
- Make remaining gaps explicit (functions stubs, OAuth leftovers, billing UI, extension landing).
- Give later customization a checklist that maps to files and APIs.

**Non-Goals:**

- Implementing every Cloud Function or recreating Stripe/BrowserStack in this change.
- Shipping a production self-host distribution.
- Removing all pricing/billing UI in this pass (limits are bypassed; pages may remain).
- Changing extension packaging pipelines beyond documenting the config gap.

## Decisions

### 1. Local backend as a sibling Go service

- **Choice**: `local-auth-server/` with Gin + GORM, SQLite by default (Postgres optional).
- **Why**: Keeps the React app thin; no Firebase Admin; single binary for auth + documents + RTDB + files.
- **Alternative considered**: Emulating Firebase in the browser only — rejected because rules/mocks/session data need a durable store and shared APIs.

### 2. Feature flag via `VITE_LOCAL_AUTH_URL`

- **Choice**: When set, AuthScreen shows `LocalAuthCard`; backend HTTP client targets that origin.
- **Why**: One env var flips local mode without a separate app build flavor.
- **Trade-off**: Mixing local auth with remaining cloud env vars can still hit remote hosts for OAuth/analytics.

### 3. Premium unlock at the limiter layer

- **Choice**: `useFeatureLimiter` always returns unlimited/enabled; `PremiumFeature` always continues; `ProtectedRoute` ignores `premiumRequired`; local users get `isPremium: true`.
- **Why**: One choke point covers rules limits, popovers, and many feature flags without editing every call site.
- **Trade-off**: Pricing modals, banners, and badges can still render; remote-account `isPremium` still follows subscription listeners if cloud auth is used.

### 4. `/start` hard-redirect to local Vite

- **Choice**: `BStackAuthStart` uses `window.location.replace("http://localhost:41237")` when not logged in.
- **Why**: User asked to skip BrowserStack OAuth and land on the local web app for further customization.
- **Trade-off**: Extension install may still open a remote installed-success URL (`LANDING_PAGE_BASE_URL`); only `/start` is bypassed.

### 5. Cloud Functions left as explicit stubs

- **Choice**: `POST /api/fn/:name` returns `501 NOT_ENABLED`.
- **Why**: Large surface (billing, teams, shared lists, sessions email, etc.); stubbing fails loudly instead of silently calling GCP.
- **Follow-up**: Implement only the functions needed by the local workflows that matter.

## Risks / Trade-offs

- [OAuth still reachable from AuthScreen Sign up / sync paths] → Prefer local AuthScreen branch when `VITE_LOCAL_AUTH_URL` is set; later remove or guard remaining `redirectToOAuthUrl` call sites.
- [Functions return 501 for team/billing/share flows] → Document as unimplemented; implement per feature when needed.
- [Premium UI noise] → Limits are off, but banners/modals remain; remove UI when cleaning up branding.
- [Extension opens remote landing after install] → Point `LANDING_PAGE_BASE_URL` (and install success path) at localhost when building the local extension.
- [Data is local-only; no sync/backup] → Expected for local accounts (`isSyncEnabled` / `isBackupEnabled` false).

## Migration Plan

1. Run `local-auth-server` (`go run .` → `:8787`).
2. Ensure `app/.env` has `VITE_LOCAL_AUTH_URL=http://localhost:8787`.
3. Run app Vite on `:41237`.
4. Prefer extension env `local` and confirm landing URLs before relying on install → `/start` flow.
5. Rollback: unset `VITE_LOCAL_AUTH_URL` and restore premium/OAuth code from git history if cloud mode is needed again.

## Open Questions

- Which Cloud Functions are must-have for the first local customization slice (shared lists, mocks `addMock`, teams, sessions email)?
- Should pricing/billing routes be hidden entirely in local mode, or left as dead UI?
- Should extension `local.json` `LANDING_PAGE_BASE_URL` become `http://localhost:41237` by default?
- Is BrowserStack OAuth ever needed in local mode, or should all `redirectToOAuthUrl` paths be no-ops when local auth is on?
