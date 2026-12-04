# Replacing Firebase with a Go backend and a database

Status: phase 1 implemented. Phase 2 and phase 3 (section 5) are not started. Existing Firebase data is not migrated yet.

What phase 1 contains:
- `local-auth-server/`: document API (`/api/db`, Firestore-like, with batch transactions and queries), realtime (SSE), RTDB-style tree (`/api/rtdb`), file storage (`/api/files`), and `/api/fn/:name` returning `501 NOT_ENABLED`.
- `app/src/services/backend/`: client shims with the same function names as the Firebase SDK, so call sites only changed their import.
- `app/src/actions/AccountActions.js` replaces the Firebase auth actions. Google, Apple, GitHub, SSO, and email sign-in return `NOT_AVAILABLE`.
- Firebase packages, `firebase.js`, deploy scripts, and environment variables are removed.

Known gaps:
- Public file URLs for shared mocks and recordings no longer work; files require the owner's token.
- Billing, teams, invites, sharing, email, and Slack return `NOT_ENABLED` or are disabled.
- Firestore security rules are not available in this repo. The access model is an owner-based approximation (see section 4).
- SSE streams are in-process only (single server instance).
- The example collection `app/src/features/apiClient/exampleCollections/examples/collections.json` still contains a link to a public Hacker News API hosted on Firebase. It is sample data, not an SDK dependency.

## 1. Goal

Remove every Firebase dependency from this repository and replace it with a Go service backed by a database.
Authentication already uses `local-auth-server/` (username and password). This document covers the rest.

Non-goals for phase 1: billing (Stripe), team invitations by email, Slack notifications, and session-recording
sharing by email. These stay disabled and show "not enabled" in the UI until a later phase.

## 2. Current usage (inventory)

| Area | Firebase product | Approx. size | Where |
| ---- | ---------------- | ------------ | ----- |
| Auth | Firebase Auth (Google popup, email link, custom token, email/password) | ~15 call sites | `actions/FirebaseActions.js`, `hooks/AuthHandler.ts`, `components/authentication/*` |
| Data | Firestore (`doc`, `collection`, `getDoc`, `setDoc`, `updateDoc`, `where`, `orderBy`, `onSnapshot`, `writeBatch`, `runTransaction`) | ~137 files import a Firebase product; ~100 Firestore operations | `app/src/backend/*`, `features/*`, `hooks/DbListenerInit/*` |
| Realtime | Realtime Database (`userNode`, `syncingNode`) | ~8 files | `hooks/DbListenerInit/*`, `utils/files/FilesService.js` |
| Files | Storage (`firebaseStorageService.ts`, session recordings) | ~5 files | `services/firebaseStorageService.ts`, `services/clientStorageService/*` |
| Functions | Cloud Functions (`httpsCallable`) | ~172 call sites | teams, invites, subscription, sharedLists, mocks, sessionRecording, usageMetrics |
| Deploy | `firebase deploy --only hosting` | 1 script | root `package.json` (`deploy-beta`) |

Outside `app/src`, Firebase appears only in docs and scripts (`claude.md`, `run.sh`, `app/README.md`, `local-auth-server/README.md`).
`browser-extension/`, `shared/` and `common/` do not import Firebase directly.

The Cloud Functions source is in `../requestly-cloud`, which is not present in this workspace. Their behavior must be
inferred from the front-end calls, so phase 1 does not try to copy their business logic.

## 3. Target architecture

```
app (React)  ──REST (JSON)──►  Go service (Gin + GORM)  ──►  SQLite | PostgreSQL
             ◄─SSE stream────  (realtime updates)           ◄── file blobs (local disk / S3-compatible later)
```

- One Go module (`local-auth-server/`, to be renamed `backend/` later). Auth stays where it is.
- Database driver is chosen by configuration, as in the current auth service.
- The front end gets one small client module in `app/src/services/backend/` that replaces the Firebase SDK calls.

## 4. Replacement mapping

| Firebase | Replacement |
| -------- | ----------- |
| Auth (email link, custom token, email/password on Firebase) | Username and password (`local-auth-server`). |
| Auth (Google, SSO buttons) | Buttons stay in the UI. Clicking shows "not available yet" and makes no Firebase call. Real integration is added later with another provider. |
| `getDoc` / `setDoc` / `updateDoc` / `deleteDoc` | `GET/PUT/PATCH/DELETE /api/docs/:collection/:id` |
| `getDocs` with `where` / `orderBy` / `limit` | `GET /api/docs/:collection?where=...&orderBy=...&limit=...`, limited to indexed fields that the app actually uses. |
| `addDoc` | `POST /api/docs/:collection` (server generates the ID). |
| `writeBatch` / `runTransaction` | `POST /api/batch` with a list of operations, executed in one DB transaction. |
| `onSnapshot` | `GET /api/stream?collection=...&id=...` using Server-Sent Events. Client reconnects with `Last-Event-ID`. |
| Realtime Database nodes | Same as documents, stored under a reserved collection. |
| Storage upload / download URL | `PUT /api/files/:id` and `GET /api/files/:id`. Bytes are stored on disk; metadata in the DB. |
| `httpsCallable(name)` | `POST /api/fn/:name`. Each function is a Go handler. Phase 1 implements only what the core flows need. Others return `501 NOT_ENABLED`. |
| `firebase deploy` | Deployment of the Go binary and the static front end. Replaces the deploy-beta script. |

### Document storage schema

Generic table so that the app does not need one table per collection:

```
documents(
  collection   TEXT   NOT NULL,   -- e.g. "users", "rules", "mocks"
  id           TEXT   NOT NULL,
  owner_uid    TEXT,              -- for access checks
  data         JSON   NOT NULL,   -- JSON column (TEXT on SQLite)
  version      INTEGER NOT NULL,  -- increments on each write
  created_at, updated_at TIMESTAMP,
  PRIMARY KEY (collection, id)
)
```

Indexed columns (for example `owner_uid`, and a few JSON fields used in `where` clauses) are added only when a query needs them.

### Access control

Firestore security rules are not in this workspace (or are in `requestly-cloud`). The new service enforces:
- A user can read and write only documents where `owner_uid` equals their UID, unless the document belongs to a team
  they are a member of (phase 2).
- Collections that are shared or public are listed explicitly.

This must be checked with the team before implementation, because the existing rules are unknown.

## 5. Phases

**Phase 1 (core, proposed):**
1. Go: generic document API, batch API, SSE stream, file API, and the `fn` dispatcher returning `501` for unimplemented functions.
2. Front end: `services/backend` client. Replace `firebase/firestore`, `firebase/database`, and `firebase/storage` imports in `app/src`.
3. Replace Firebase Auth usage with the existing local auth client. Remove Google, email link, and SSO.
4. Covers user profile, rules, groups, mocks, API client records, environments, trash, and session recordings (metadata and files).
5. Remove the `firebase` package and `@firebase/*` overrides from `app/package.json`. Remove the `firebase` references in `package.json`, `run.sh`, and the README files.

**Phase 2:** teams and workspaces (invites, members, roles), sharing, subscriptions (Stripe), and usage metrics.

**Phase 3:** email sending (verification, invites), Slack integration, and migration of existing data from Firebase
(Firestore export to the new schema).

## 6. Risks and open questions

- **Missing source**: Cloud Functions and security rules are in `requestly-cloud`, which is not available here. Behavior
  for teams, billing, and permissions may differ from the current service.
- **Existing data**: current users have data in Firebase. Phase 1 starts with empty data unless a migration is required.
- **Realtime semantics**: Firestore listeners give offline caching and conflict handling. The SSE approach gives
  live updates but no offline cache. Offline use is not supported in phase 1.
- **Scope of removal**: the app still depends on `shared/` and `app/src/services/clientStorageService`, which call
  Firebase Storage. These are changed as part of phase 1.
- **Effort**: phase 1 is still a large change (about 137 files in the app). It should be split into reviewable PRs.

## 7. Decisions

Decided:

1. **Data migration: required.** Existing Firebase data (Firestore documents, Realtime Database nodes, Storage files)
   is exported and imported into the new schema by a separate migration script. It is planned as its own step in phase 3,
   after the new schema is stable. Phase 1 does not include it.
2. **Google and SSO login: kept as placeholders.** The buttons stay in the UI. Clicking shows "not available yet" and does not
   call Firebase. Real integration is planned later with another provider.
3. **Database: SQLite first.** The driver is already configurable, so switching to PostgreSQL later only needs a config change.

Still to confirm before implementation:

4. Phase 1 scope as listed in section 5.
