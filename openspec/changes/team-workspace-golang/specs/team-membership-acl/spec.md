## ADDED Requirements

### Requirement: Team document membership reads

`local-auth-server` SHALL allow a signed-in user to read a `teams/{teamId}` document when that user's uid appears in `members` with role `admin`, `write`, or `read`, even if the document's stored owner field is another user.

#### Scenario: Member reads team document
- **WHEN** a member requests `teams/{teamId}` through the document API
- **THEN** the server returns the team document

#### Scenario: Non-member cannot read team document
- **WHEN** a signed-in user who is not in `members` requests `teams/{teamId}`
- **THEN** the server denies access

### Requirement: Team listing query for members

The document query API SHALL support the app's available-teams listener: querying collection `teams` with a filter on `members.{uid}.role` in `admin`/`write`/`read` MUST return teams the caller belongs to, not only documents whose owner column equals the caller.

#### Scenario: Available teams listener receives membership matches
- **WHEN** a signed-in client runs a query equivalent to `collection(teams) where members.{uid}.role in [admin, write, read]`
- **THEN** each matching team document the user belongs to is included in the result set

#### Scenario: Deleted teams excluded by app filter remain filterable
- **WHEN** team documents include a `deleted` (or equivalent) flag
- **THEN** the raw query may still return them and the client MAY filter them out; the server MUST NOT hide membership solely because the owner column differs from the caller

### Requirement: Team document writes by role

Direct writes to `teams/{teamId}` (for example rename via `updateDoc`) SHALL be allowed for members with sufficient role (at least `admin` for name and membership-sensitive fields). Callers without sufficient role MUST be denied.

#### Scenario: Admin renames workspace
- **WHEN** an admin updates `name` on `teams/{teamId}`
- **THEN** the document is updated

#### Scenario: Read-only member cannot rename
- **WHEN** a `read` role member attempts to update `name` on `teams/{teamId}`
- **THEN** the server denies the write

### Requirement: Team sync RTDB access for members

Paths under `teamSync/{teamId}/...` SHALL be readable and writable by any current member of that team. Authorization MUST be based on team membership, not solely on the RTDB row owner uid of the first writer.

#### Scenario: Second member reads team sync records
- **WHEN** member B reads `teamSync/{teamId}/records` after member A wrote rules there
- **THEN** member B receives the shared records

#### Scenario: Non-member denied on team sync
- **WHEN** a user who is not a member of the team reads or writes `teamSync/{teamId}/records`
- **THEN** the server denies the operation

### Requirement: Invite document access

Invite documents used by team flows SHALL be readable/writable only by authorized parties (e.g. inviting admins, invitees verifying their invite, or server-side callable handlers). Arbitrary users MUST NOT list or mutate unrelated invites.

#### Scenario: Invitee can verify own invite via callable
- **WHEN** an invitee uses `invites-verifyInvite` for an invite addressed to them (or a public invite)
- **THEN** verification can succeed without granting broad collection listing of all invites

#### Scenario: Unrelated user cannot accept another's email invite
- **WHEN** a signed-in user whose email does not match a non-public invite attempts to accept it
- **THEN** the server rejects accept with an appropriate error (for example `invalid_email`)
