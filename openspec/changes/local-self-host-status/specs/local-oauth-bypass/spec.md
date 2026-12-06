## ADDED Requirements

### Requirement: Auth start lands on local web app

The `/start` route SHALL NOT send unsigned-in users into BrowserStack OAuth. It SHALL send them to the local web app origin used for development/customization.

#### Scenario: Unsigned-in user hits /start
- **WHEN** an unsigned-in user opens `/start`
- **THEN** the browser navigates to the local web app (`http://localhost:41237` by default) without opening `VITE_BACKEND_BASE_URL/oauth/authorize`

#### Scenario: Already signed-in user hits /start
- **WHEN** a signed-in user opens `/start`
- **THEN** the app redirects them to the normal home experience

### Requirement: Extension install path is local-aware

When using a local extension build, install and landing URLs SHOULD open the local web app rather than remote beta/prod hosts. Gaps in env config are tracked as unfinished work until fixed.

#### Scenario: Local extension WEB_URL
- **WHEN** the extension is built with the local env config
- **THEN** in-extension links that use `WEB_URL` open `http://localhost:41237`

#### Scenario: Landing page still remote (current gap)
- **WHEN** the local env config still sets `LANDING_PAGE_BASE_URL` to a remote host
- **THEN** post-install tab open may still hit the remote site until that config is updated
