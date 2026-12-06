## Context

The app already talks to `local-auth-server` through Firestore-shaped (`/api/db`), RTDB-shaped (`/api/rtdb`), and callable (`/api/fn/:name`) adapters. Team workspace UI still assumes Firebase Cloud Functions:

| Callable | App usage |
| --- | --- |
| `teams-createTeam` | Create shared workspace |
| `teams-getTeamUsers` | Member list / avatars |
| `teams-isTeamAdmin` | Admin gates in TeamViewer |
| `teams-getPendingTeamInvites` | Join workspace / pending invites |
| `invites-createTeamInvites` | Email invites from share / member table |
| `invites-createOrganizationTeamInvite` | Domain-wide invite on create |
| `invites-upsertTeamCommonInvite` | Public / domain invite link |
| `invites-getTeamPublicInvite` | Load public invite state |
| `invites-acceptInvite` / `verifyInvite` / `revokeInvite` | Invite lifecycle |

Today every name returns `501 NOT_ENABLED`. Separately, document and RTDB ACL are **owner-only**: queries on `teams` filter `owner = uid`, and `teamSync/{teamId}/...` is owned by the first writer. Even if create wrote a team doc, other members could not list it or sync shared rules.

Workspace listing uses Firestore:

```ts
query(collection(db, "teams"), where(`members.${uid}.role`, "in", ["admin", "write", "read"]))
```

Team rule sync uses RTDB path `teamSync/{teamId}/records` (plus `userConfig/{uid}/rulesConfig`).

## Goals / Non-Goals

**Goals:**

- Make create → list → switch → invite → accept → member sync work against the local Go server with no Firebase Functions.
- Preserve existing app call sites and response shapes (`httpsCallable` → `{ data: T }`).
- Enforce membership-based read/write for `teams` docs and `teamSync` trees.
- Cover the minimum invite UX (email invite records, public link, accept/verify/revoke) without real email delivery.

**Non-Goals:**

- Billing / Stripe / `billing-*` callables or workspace↔billing mapping.
- Real SMTP or BrowserStack org directory for domain invites.
- Rewriting React workspace UI or introducing a new REST resource style beside `/api/fn`.
- `WorkspaceType.LOCAL` (filesystem) workspaces.
- Shared lists, mocks helpers, or other non-team Cloud Functions.

## Decisions

### 1. Implement teams/invites as callable handlers, not a new REST surface

- **Choice**: Extend `CallFunction` with a name→handler map for the inventory above; keep document writes inside those handlers (and allow client `updateDoc` for rename where already used).
- **Why**: App already uses `httpsCallable`; zero frontend migration.
- **Alternative considered**: Dedicated `/api/teams` REST — cleaner API, but forces widespread app changes for little local benefit.

### 2. Store teams and invites as documents with known shapes

- **Choice**:
  - `teams/{teamId}`: `{ name, owner, members: { [uid]: { role, ... } }, workspaceType, archived?, deleted?, createdAt }`
  - `invites/{inviteId}`: `{ email?, teamId, role, status, usage, metadata, public?, domains?, createdBy, createdAt, expiresAt? }`
- **Why**: Matches what `useFetchTeamWorkspaces`, Invite screens, and public-link UI already expect.
- **Alternative considered**: Separate SQL tables only — rejected as primary store because listing still goes through Firestore adapter; SQL can back documents later if needed.

### 3. Membership ACL for `teams` and `teamSync`

- **Choice**:
  - Documents under `teams/*`: readable if `members[uid].role` ∈ {admin, write, read}; writable for admin (and write role where product already allows); create only via `teams-createTeam` (handler sets owner + admin member).
  - Query on `teams`: do **not** restrict by document `owner` column; filter by membership in application logic (or load candidates and filter `members` in `runQuery` for this root).
  - RTDB under `teamSync/{teamId}/...`: any member of that team may read/write; store a stable owner (e.g. team id or creating uid) but authorize via membership lookup.
- **Why**: Owner-only ACL is the hard blocker for shared workspaces.
- **Alternative considered**: Duplicate team docs under each member’s user path — rejected; breaks existing queries and IDs.

### 4. Local invite semantics without email

- **Choice**: `invites-createTeamInvites` creates invite docs keyed by email; delivery is a no-op (invite appears in pending list / join UI). Public invites use a stable or generated `inviteId` returned to the client for `/invite/:id` links on the local origin.
- **Why**: Self-host often has no mailer; pending + public link still enable multi-user testing on one server.
- **Trade-off**: Domain org invite (`invites-createOrganizationTeamInvite`) can return success with empty fan-out or invite only known local users sharing the email domain.

### 5. Response compatibility over cloud parity

- **Choice**: Match the fields the app reads (`teamId`, `success`, `users`, `invite`, `inviteId`, `public`, `domains`, error codes like `invite_not_found`). Omit unused billing/AppSumo/BrowserStack fields or return safe defaults.
- **Why**: Avoids frontend churn; local product does not need cloud subscription metadata on teams.

### 6. Keep rename via Firestore `updateDoc`

- **Choice**: Leave `renameWorkspace` as `updateDoc(teams/{id}, { name })` once ACL allows admin write.
- **Why**: Already local-adapter-backed; no callable required.

## Risks / Trade-offs

- [Nested field query `members.{uid}.role`] → Ensure `getField` / `matchesAll` support dotted paths (already used in tests); membership ACL must not exclude rows before the where-filter runs.
- [Invite email without SMTP] → Document that invites are in-app only; optional future webhook/SMTP hook.
- [Race on teamSync first writer] → Membership check must not depend on RTDB row owner alone.
- [Admin-only mutations] → Enforce role checks inside callables and on direct doc writes to `teams`/`invites`.
- [Partial function map] → Unlisted names stay `501 NOT_ENABLED` so gaps remain visible.

## Migration Plan

1. Deploy updated `local-auth-server` with team handlers + ACL.
2. No app env change if `VITE_LOCAL_AUTH_URL` already points at the server.
3. Existing empty local DBs need no migration; old owner-only team docs (if any) remain readable only by owner until recreated.
4. Rollback: revert server binary; callables return 501 again; ACL reverts to owner-only.

## Open Questions

- Should `invites-createOrganizationTeamInvite` auto-add all local users with the same email domain, or only create a domain-enabled common invite?
- Soft-delete (`deleted: true`) vs hard delete for leave/remove-member flows if those UI paths appear later?
- Do we need a membership cache for RTDB hot paths, or is a `teams/{id}` doc read per authorization acceptable for local scale?
