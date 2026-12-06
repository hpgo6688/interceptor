## ADDED Requirements

### Requirement: Local username/password authentication

The system SHALL allow users to register and log in with a username and password against `local-auth-server` when `VITE_LOCAL_AUTH_URL` is set. There SHALL be no email-based recovery in this mode.

#### Scenario: Register a new local account
- **WHEN** the user submits a valid username and password on the register form
- **THEN** the server creates the account, returns a JWT and user profile, and the app stores the token and marks the user logged in

#### Scenario: Log in with an existing local account
- **WHEN** the user submits correct credentials on the login form
- **THEN** the server returns a JWT and user profile, and the app restores the signed-in state

#### Scenario: Invalid credentials
- **WHEN** the user submits an incorrect password
- **THEN** the server rejects the login without revealing whether the username exists, and after repeated failures the account MAY be temporarily locked

### Requirement: Local session restore

The app SHALL restore a local session from the stored JWT on startup when local auth is enabled.

#### Scenario: Valid token on startup
- **WHEN** the app loads with a stored local auth token that `/api/auth/me` accepts
- **THEN** the user is signed in without visiting the login form

#### Scenario: Expired or rejected token
- **WHEN** `/api/auth/me` returns 401 for the stored token
- **THEN** the app clears the token and treats the user as logged out

### Requirement: Local auth UI replaces cloud auth forms

When local auth is enabled, AuthScreen and the onboarding auth component SHALL show `LocalAuthCard` instead of BrowserStack/email/Google flows.

#### Scenario: Local auth enabled
- **WHEN** `VITE_LOCAL_AUTH_URL` is a non-empty URL
- **THEN** the auth UI presents username/password login and register

#### Scenario: Local auth disabled
- **WHEN** `VITE_LOCAL_AUTH_URL` is unset or empty
- **THEN** the existing cloud-oriented auth UI remains available
