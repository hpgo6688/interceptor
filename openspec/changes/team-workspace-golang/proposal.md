## Why

Local/self-hosted mode already has Go auth and Firestore/RTDB/Storage adapters, but team workspaces still call Cloud Functions that return `501 NOT_ENABLED`. Without Go-side team create/invite/member APIs and membership-aware ACL, users cannot create shared workspaces, list them, or sync rules under a team. This change closes that gap so team workspace works end-to-end against `local-auth-server`.

## What Changes

- Implement the team/invite callable surface used by the app (`teams-*`, `invites-*`) on `local-auth-server` via `POST /api/fn/:name`, matching existing `httpsCallable` request/response shapes where practical.
- Persist team and invite data in the local document store (`teams`, invite records) so create/list/join flows no longer depend on Firebase Functions.
- Extend document and RTDB ACL so team **members** (not only the document/node owner) can read/write shared team documents and `teamSync/{teamId}/...` paths according to role.
- Keep local/personal workspaces and billing/Stripe out of scope; domain-wide org invites can be simplified or stubbed where email/org directory is unavailable locally.
- App code continues to use existing adapters (`services/backend/functions`, Firestore, RTDB); prefer server-side implementations over rewriting React workspace UI.

## Capabilities

### New Capabilities

- `team-workspace-api`: Local Go implementations of team and invite callables needed for create workspace, list members, pending invites, accept/revoke/verify invites, admin checks, and public/common invite links.
- `team-membership-acl`: Membership-based access control for `teams` documents and `teamSync` RTDB trees so shared workspace listing and rule sync work for all members.

### Modified Capabilities

- (none — no archived specs under `openspec/specs/` yet; this builds on the local data backend from `local-self-host-status`)

## Impact

- **Server**: `local-auth-server/` — new function handlers, team/invite models or document conventions, ACL changes in `policy.go` / `store.go` / `rtdb.go`, tests
- **App**: No required UI rewrite; existing hooks (`useCreateWorkspace`, `useFetchTeamWorkspaces`, TeamViewer, SharingModal, Invite flows) keep calling `httpsCallable` / Firestore / RTDB
- **Data**: `teams/{teamId}` docs with `members.{uid}.role`; invite records; RTDB `teamSync/{teamId}/records` (and userConfig under team)
- **Out of scope**: Stripe/billing team mapping, BrowserStack org sync, real email delivery for invites, local filesystem (`WorkspaceType.LOCAL`) workspaces, shared-lists Cloud Functions
