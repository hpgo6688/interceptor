# local-auth-server

Local backend for Requestly (Go + Gin + GORM): username/password auth, document store, realtime, and file storage. No email, no third-party cloud.
The database is chosen by configuration: SQLite (default) or PostgreSQL, and more can be added.

## Run

```bash
cd local-auth-server
go run .            # one-shot; SQLite at ./data/auth.db, http://127.0.0.1:8787
make watch          # auto-rebuild + restart on .go / yaml changes (Air)
go test ./...
```

`make watch` downloads Air on first use (`go run github.com/air-verse/air@v1.62.0`) and reads `.air.toml`. Stop with Ctrl+C.

Then start the app normally. The app talks to this server through `VITE_LOCAL_AUTH_URL`
(set in `app/.env`).

## Choosing the database

Copy `config.example.yaml` to `config.yaml` (git-ignored) and edit `database`:

```yaml
database:
  driver: postgres     # sqlite | postgres
  dsn: postgres://USER:PASSWORD@localhost:5432/requestly_auth?sslmode=disable
```

| driver     | `dsn`                                              | default                 |
| ---------- | -------------------------------------------------- | ----------------------- |
| `sqlite`   | file path                                          | `<data_dir>/auth.db`    |
| `postgres` | connection URL (database must already exist)       | none, DSN is required   |

Tables are created automatically on start (GORM AutoMigrate). Create the PostgreSQL database
first, e.g. `createdb requestly_auth`.

Without a config file, use env vars: `AUTH_DB_DRIVER=postgres AUTH_DB_DSN=... go run .`

### Adding another database

1. Add the GORM dialector dependency (e.g. `go get gorm.io/driver/mysql`).
2. Create `driver_mysql.go`:

```go
func init() {
	RegisterDriver("mysql", DriverSpec{
		Dialector: func(dsn string) (gorm.Dialector, error) { return mysql.Open(dsn), nil },
		// DefaultDSN: optional; leave nil if the DSN must always be configured.
	})
}
```

It is then selectable with `driver: mysql`; nothing else changes.

## Configuration

Priority: environment variable > `config.yaml` > default. Use `AUTH_CONFIG=/path/to/file.yaml`
for a different file (it must exist when set explicitly).

| config.yaml                 | env var                | default                                         |
| --------------------------- | ---------------------- | ----------------------------------------------- |
| `database.driver`           | `AUTH_DB_DRIVER`       | `sqlite`                                        |
| `database.dsn`              | `AUTH_DB_DSN`          | driver default                                  |
| `data_dir`                  | `AUTH_DATA_DIR`        | `./data`                                        |
| `server.host`               | `AUTH_HOST`            | `127.0.0.1`                                     |
| `server.port`               | `AUTH_PORT`            | `8787`                                          |
| `server.token_ttl_hours`    | `AUTH_TOKEN_TTL_HOURS` | `720` (30 days)                                 |
| `server.allowed_origins`    | `AUTH_ALLOWED_ORIGINS` | `http://localhost:41237,http://127.0.0.1:41237` |
| (env only)                  | `AUTH_JWT_SECRET`      | random, generated once into `data_dir/jwt_secret` |

`AUTH_DATABASE_URL` still works as an alias of `AUTH_DB_DSN`.

## Tests against another database

Tests always run on SQLite. To also run them on PostgreSQL, point at a **dedicated test database**
(the tests drop and recreate its `users` table):

```bash
AUTH_TEST_DB_DSN="postgres://USER:PASSWORD@localhost:5432/requestly_auth_test?sslmode=disable" go test ./...
# other driver: AUTH_TEST_DB_DRIVER=mysql (default: postgres)
```

## API

| Method | Path                 | Body                                    | Result                       |
| ------ | -------------------- | --------------------------------------- | ---------------------------- |
| POST   | `/api/auth/register` | `{ username, password, displayName? }`  | `201 { token, user }`        |
| POST   | `/api/auth/login`    | `{ username, password }`                | `200 { token, user }`        |
| GET    | `/api/auth/me`       | `Authorization: Bearer <token>`         | `200 { user }`               |
| GET    | `/healthz`           |                                         | `200 { status: "ok" }`       |

Errors: `{ "code": "USERNAME_TAKEN" | "INVALID_CREDENTIALS" | "ACCOUNT_LOCKED" | ..., "message": "..." }`.

Rules: username 3-32 chars (`A-Z a-z 0-9 _ . -`, case-insensitive unique); password 8-72 bytes.
Passwords are hashed with bcrypt. 5 wrong passwords lock the account for 15 minutes.
There is no email, so there is no password recovery.

## Team workspaces (local)

Shared team workspaces are implemented on this server (no Firebase Functions).

| Callable | Purpose |
| -------- | ------- |
| `teams-createTeam` | Create `teams/{id}` with caller as admin owner |
| `teams-deleteTeam` | Owner soft-deletes workspace; clears invites, `teamSync`, and `environments/team-*` |
| `teams-getTeamInfo` | Team details for Workspace settings (name, owner, …) |
| `teams-getTeamUsers` | List members |
| `teams-isTeamAdmin` | Admin check |
| `teams-getPendingTeamInvites` | Pending invites for the caller |
| `invites-createTeamInvites` | Create invite docs for usernames (no SMTP) |
| `invites-upsertTeamCommonInvite` / `invites-getTeamPublicInvite` | Public invite link |
| `invites-verifyInvite` / `invites-acceptInvite` / `invites-revokeInvite` | Invite lifecycle |
| `invites-createOrganizationTeamInvite` | Invite local users whose username ends with `.domain` |

**Invites without email:** put the invitee's **username** in the email field. Public links use `{appOrigin}/invite/{inviteId}`. Nothing is sent over SMTP.

**ACL:** members of a team can read `teams/{id}` and query the `teams` collection; admins can update (e.g. rename). RTDB path `teamSync/{teamId}/...` is readable/writable by any current member. Other `/api/fn/:name` callables (billing, sharedLists, …) still return `501 NOT_ENABLED`.
