## ADDED Requirements

### Requirement: Create shared team workspace

`local-auth-server` SHALL implement `teams-createTeam` so a signed-in user can create a shared workspace document and become its admin owner. The callable response MUST include `teamId` in the shape the app already expects via `httpsCallable`.

#### Scenario: Successful team create
- **WHEN** a signed-in client calls `POST /api/fn/teams-createTeam` with a team name
- **THEN** the server creates `teams/{teamId}` with the caller as `owner` and `members.{uid}.role = admin`, and returns `{ teamId }`

#### Scenario: Unauthenticated create rejected
- **WHEN** a client calls `teams-createTeam` without a valid Bearer token
- **THEN** the server rejects the request

### Requirement: List team members

The server SHALL implement `teams-getTeamUsers` to return member profiles for a team the caller belongs to.

#### Scenario: Member fetches users
- **WHEN** a team member calls `teams-getTeamUsers` with `{ teamId }`
- **THEN** the response includes `success: true` and a `users` array of member records usable by the app

#### Scenario: Non-member denied
- **WHEN** a signed-in user who is not in `members` calls `teams-getTeamUsers`
- **THEN** the server denies the request or returns a non-success result without leaking member data

### Requirement: Admin check

The server SHALL implement `teams-isTeamAdmin` reflecting whether the caller has admin role on the team.

#### Scenario: Admin detects admin
- **WHEN** an admin member calls `teams-isTeamAdmin` for their team
- **THEN** the response indicates the caller is an admin

#### Scenario: Non-admin detects non-admin
- **WHEN** a read/write member calls `teams-isTeamAdmin`
- **THEN** the response indicates the caller is not an admin

### Requirement: Pending invites listing

The server SHALL implement `teams-getPendingTeamInvites` so the app can load invites relevant to the caller (by email and/or domain flags as requested).

#### Scenario: Pending invites for caller email
- **WHEN** a signed-in user calls `teams-getPendingTeamInvites` with email matching enabled
- **THEN** the response includes `success` and `pendingInvites` for open invites addressed to that user

### Requirement: Email-style team invites

The server SHALL implement `invites-createTeamInvites` to create invite documents for given emails without requiring SMTP. Invites MUST appear in pending/verify flows on the same server.

#### Scenario: Create invites for emails
- **WHEN** a team admin (or authorized inviter) calls `invites-createTeamInvites` with team id and email list
- **THEN** invite documents are stored and the callable returns a success-shaped payload the share UI can consume

#### Scenario: Non-admin cannot invite
- **WHEN** a non-admin member calls `invites-createTeamInvites`
- **THEN** the server rejects the invite creation

### Requirement: Public and common invite links

The server SHALL implement `invites-upsertTeamCommonInvite` and `invites-getTeamPublicInvite` so TeamViewer can enable/disable a public invite link and load its state (`inviteId`, `public`, `domains`).

#### Scenario: Enable public invite
- **WHEN** an admin upserts a common invite with `publicEnabled: true`
- **THEN** the response includes `success: true` and an `inviteId` suitable for `{origin}/invite/{inviteId}`

#### Scenario: Load public invite state
- **WHEN** a member calls `invites-getTeamPublicInvite` for a team with a public invite
- **THEN** the response reports `success`, `inviteId`, and `public` consistently with the stored invite

#### Scenario: Revoke public invite
- **WHEN** an admin upserts with `publicEnabled: false`
- **THEN** subsequent public join via that link fails verification or accept

### Requirement: Invite verify, accept, and revoke

The server SHALL implement `invites-verifyInvite`, `invites-acceptInvite`, and `invites-revokeInvite` with error codes the Invite UI already handles (`invite_not_found`, `invite_expired`, `invite_already_accepted`, `invalid_email`, `not_logged_in` as applicable).

#### Scenario: Verify valid invite
- **WHEN** a signed-in user verifies an open invite id
- **THEN** the response includes invite metadata (team id/name, owner display name) and `success: true` when the caller may accept it

#### Scenario: Accept invite adds membership
- **WHEN** an eligible user accepts an invite
- **THEN** they are added to `teams/{teamId}.members` with the invite role and the invite is marked accepted/consumed per its usage rules

#### Scenario: Revoke pending invite
- **WHEN** an admin revokes a pending invite
- **THEN** verify/accept for that invite id fails thereafter

### Requirement: Organization domain invite (local simplification)

The server SHALL implement `invites-createOrganizationTeamInvite` without external email/org providers. Behavior MUST be deterministic for local mode (domain-enabled common invite and/or invites for existing local users on that domain) and MUST NOT call remote cloud services.

#### Scenario: Domain invite without remote directory
- **WHEN** create-workspace flow calls `invites-createOrganizationTeamInvite` with a domain and team id
- **THEN** the server completes without cloud calls and returns a success or documented local no-users outcome the UI already handles

### Requirement: Unrelated callables stay disabled

Team workspace work MUST NOT silently enable unrelated Cloud Function names. Names outside the teams/invites inventory MUST continue to return an explicit not-enabled error.

#### Scenario: Unrelated function still stubbed
- **WHEN** the app calls a non-team function that is not implemented (for example a billing callable)
- **THEN** the server responds with a not-enabled / not-implemented error
