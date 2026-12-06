## 1. Local auth server

- [x] 1.1 Create `local-auth-server` (Go + Gin + GORM) with health check
- [x] 1.2 Implement register / login / me with JWT, bcrypt, lockout rules
- [x] 1.3 Support SQLite default and Postgres via config/env
- [x] 1.4 Document run/config in `local-auth-server/README.md`

## 2. App local auth UI and session

- [x] 2.1 Add `features/localAuth` (config, api, session, LocalAuthCard)
- [x] 2.2 Wire AuthScreen / onboarding auth to LocalAuthCard when `VITE_LOCAL_AUTH_URL` is set
- [x] 2.3 Restore local session in AuthHandler on startup
- [x] 2.4 Set local user `isPremium: true` and disable sync/backup flags

## 3. Local data backend adapters

- [x] 3.1 Shared HTTP client (`services/backend/http.ts`) with Bearer token
- [x] 3.2 Firestore-shaped document API client + server `/api/db` (CRUD, query, batch, stream)
- [x] 3.3 RTDB-shaped tree API client + server `/api/rtdb` (get/write/stream)
- [x] 3.4 Storage-shaped file API client + server `/api/files` (put/get/delete)
- [x] 3.5 Functions adapter calling `/api/fn/:name`
- [ ] 3.6 Implement required Cloud Function replacements beyond `501 NOT_ENABLED` (billing, teams, shared lists, mocks helpers, sessions email, etc. — pick per feature)
  - Partial: teams/invites (+ membership ACL) done in change `team-workspace-golang`. Still open: billing, sharedLists, mocks helpers, sessions email, etc.

## 4. OAuth / install bypass

- [x] 4.1 Change `/start` (`BStackAuthStart`) to redirect unsigned-in users to `http://localhost:41237`
- [ ] 4.2 Guard or remove remaining `redirectToOAuthUrl` call sites when local auth is on (AuthScreen signup, HeaderUser, banners, SignupWithBStackCard, NewSignupCard, AuthModal)
- [ ] 4.3 Point extension local env `LANDING_PAGE_BASE_URL` (and install success path) at local web app instead of `https://beta.requestly.com`
- [ ] 4.4 Decide whether `app/.env` should drop or stub BrowserStack / `VITE_BACKEND_BASE_URL` OAuth hosts for local mode

## 5. Premium unlock

- [x] 5.1 Short-circuit `useFeatureLimiter` (unlimited / always enabled / never limit-reached)
- [x] 5.2 Make `PremiumFeature` always continue without upgrade UI
- [x] 5.3 Ignore `premiumRequired` in `ProtectedRoute`
- [ ] 5.4 Hide or remove leftover Premium/pricing UI noise in local mode (PricingModal mounts, PlanExpiredBanner, PremiumPlanBadge, PremiumIcon call sites)
- [ ] 5.5 Confirm GrowthBook / remote banners do not reintroduce gates for local users

## 6. Verification and packaging (not done)

- [ ] 6.1 End-to-end: local-auth-server + app + local extension install → local web login → create/save rule
- [ ] 6.2 Inventory which `httpsCallable` names the local product still needs
- [ ] 6.3 Document a minimal local-dev runbook (ports 8787 / 41237, env flags, extension `local` build)
