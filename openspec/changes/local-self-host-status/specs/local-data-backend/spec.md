## ADDED Requirements

### Requirement: Document store API

`local-auth-server` SHALL expose an authenticated document API under `/api/db` that the app's Firestore adapter uses for reads, writes, queries, batches, and change streams.

#### Scenario: Authenticated document write and read
- **WHEN** a signed-in client writes a document through the Firestore adapter
- **THEN** the document is stored by the local server and can be read back with the same path semantics

#### Scenario: Unauthenticated document access denied
- **WHEN** a client calls `/api/db` without a valid Bearer token
- **THEN** the server rejects the request

### Requirement: Realtime tree API

`local-auth-server` SHALL expose an authenticated realtime tree API under `/api/rtdb` that the app's database adapter uses for value get/set/update/remove and streams.

#### Scenario: Node write and stream
- **WHEN** a signed-in client writes a node path through the RTDB adapter
- **THEN** the value is persisted and subscribed listeners receive the update

### Requirement: File storage API

`local-auth-server` SHALL expose authenticated file put/get/delete under `/api/files` for the app's storage adapter.

#### Scenario: Owner-only file access
- **WHEN** a signed-in user uploads a file to a path
- **THEN** only that owner can download or delete that path

### Requirement: Callable functions surface

The app's functions adapter SHALL call `POST /api/fn/:name` on the local server. Functions that are not implemented MUST fail with an explicit not-enabled error rather than calling a remote cloud backend.

#### Scenario: Unimplemented function
- **WHEN** the app invokes a callable function that the local server does not implement
- **THEN** the server responds with a not-enabled / not-implemented error

#### Scenario: Implemented function (future)
- **WHEN** a required local workflow depends on a named function and that function is implemented
- **THEN** the adapter returns the function result through the same `httpsCallable` shape
