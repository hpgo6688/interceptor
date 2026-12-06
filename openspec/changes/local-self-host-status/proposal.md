## Why

Requestly is being customized for local/self-hosted use: username/password auth, a local backend that replaces Firebase/cloud APIs, and removal of BrowserStack OAuth and Premium gating. Progress is uneven across auth, data, billing, and the extension. This change records what already works and what is still open, so later customization has a clear baseline.

## What Changes

- Document the implemented local stack: `local-auth-server`, app `localAuth` UI/session, Firestore/RTDB/Storage adapters, `/start` → localhost redirect, and Premium limit bypass.
- Document remaining gaps: Cloud Functions stubs, OAuth/BStack entry points still live outside `/start`, Premium/billing UI still mounted, extension install still opens remote landing URLs, and cloud env vars still present in `app/.env`.
- Define capability requirements for local auth, local data backend, OAuth bypass, and premium unlock so unfinished work can be applied as concrete tasks.

## Capabilities

### New Capabilities

- `local-auth`: Username/password register/login/session restore against `local-auth-server`, with AuthScreen showing `LocalAuthCard` when `VITE_LOCAL_AUTH_URL` is set.
- `local-data-backend`: Local replacements for Firestore, Realtime Database, Storage, and callable Functions used by the app when local auth is enabled.
- `local-oauth-bypass`: Install/auth start flows land on the local web app instead of BrowserStack OAuth.
- `local-premium-unlock`: Premium feature limits and route-level premium gates are disabled for local use.

### Modified Capabilities

- (none — no existing specs under `openspec/specs/` yet)

## Impact

- **Server**: `local-auth-server/` (Go + Gin + GORM; SQLite/Postgres)
- **App**: `app/src/features/localAuth/`, `app/src/services/backend/`, auth screens, `BStackAuthStart`, `useFeatureLimiter`, `PremiumFeature`, `ProtectedRoute`
- **Extension**: `browser-extension` env configs (`beta.json` / `local.json`) still point install success / landing at remote hosts
- **Config**: `app/.env` still includes BrowserStack, Stripe, GrowthBook, and `dev.backend.requestly.io` URLs alongside `VITE_LOCAL_AUTH_URL`
- **Out of scope for “done”**: real Cloud Function implementations, Stripe/billing, email/SSO, password recovery, production packaging of the local stack
