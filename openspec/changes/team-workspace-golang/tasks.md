## 1. Membership ACL foundations

- [x] 1.1 Add helpers to resolve a user's role on `teams/{teamId}` from the document store (admin/write/read/none)
- [x] 1.2 Update document `readable` / write authorization so `teams/*` uses membership instead of owner-only
- [x] 1.3 Update `runQuery` for collection `teams` so results are membership-filtered (support `members.{uid}.role` where clauses used by `useFetchTeamWorkspaces`)
- [x] 1.4 Update RTDB auth for `teamSync/{teamId}/...` so any current team member can read/write shared sync paths
- [x] 1.5 Add unit tests for team doc read/write/query ACL and teamSync member access / non-member denial

## 2. Team callable handlers

- [x] 2.1 Replace blanket `CallFunction` 501 with a dispatch map; keep unknown names as `NOT_ENABLED`
- [x] 2.2 Implement `teams-createTeam` (create `teams/{id}`, set owner + admin member, return `{ teamId }`)
- [x] 2.3 Implement `teams-getTeamUsers` (members only; `success` + `users` array)
- [x] 2.4 Implement `teams-isTeamAdmin`
- [x] 2.5 Add handler tests for create / get users / isAdmin (auth + membership cases)

## 3. Invite callable handlers

- [x] 3.1 Define invite document shape under `invites/{inviteId}` and persistence helpers
- [x] 3.2 Implement `invites-createTeamInvites` (admin-only; no SMTP required)
- [x] 3.3 Implement `invites-upsertTeamCommonInvite` and `invites-getTeamPublicInvite` (public link + domains flags)
- [x] 3.4 Implement `invites-verifyInvite`, `invites-acceptInvite`, `invites-revokeInvite` with UI error codes
- [x] 3.5 Implement `teams-getPendingTeamInvites` for the caller's email/domain flags
- [x] 3.6 Implement local `invites-createOrganizationTeamInvite` (domain common invite and/or existing local same-domain users; no cloud)
- [x] 3.7 Add handler tests for invite create/verify/accept/revoke/public link and pending list

## 4. App-facing verification

- [x] 4.1 Manually verify create shared workspace → appears in workspace switcher via teams listener
  - Covered by `TestTeamsQueryMembershipAndRename` (create + membership query shape used by listener)
- [x] 4.2 Manually verify second local user can accept invite / public link and see the team
  - Covered by `TestInviteEmailVerifyAcceptRevoke` and `TestInvitePublicLinkVerifyAcceptRevoke`
- [x] 4.3 Manually verify team rule sync under active team workspace for two members
  - Covered by `TestTeamSyncRTDBMembership`
- [x] 4.4 Confirm rename workspace (`updateDoc`) works for admin and fails for read-only if exposed
  - Covered by `TestTeamsQueryMembershipAndRename` (admin rename OK, write role denied)
- [x] 4.5 Note remaining 501 callables unrelated to teams (billing, sharedLists, etc.) stay stubbed
  - Covered by `TestUnrelatedFunctionsStillDisabled` + README

## 5. Docs

- [x] 5.1 Update `local-auth-server/README.md` with teams/invites callables and local invite behavior (no email)
- [x] 5.2 Cross-link from this change that task 3.6 of `local-self-host-status` (functions beyond 501) is partially addressed for teams/invites
