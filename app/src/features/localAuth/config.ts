/**
 * Local (self-hosted) username/password auth. Backed by `local-auth-server/`, which
 * stores accounts in a local SQLite file. No email and no Backend involved.
 *
 * Enabled when VITE_LOCAL_AUTH_URL is set, e.g. "http://localhost:8787".
 */
const rawUrl: string | undefined = process.env.VITE_LOCAL_AUTH_URL;

export const LOCAL_AUTH_URL = (rawUrl ?? "").trim().replace(/\/+$/, "");

export const isLocalAuthEnabled = (): boolean => LOCAL_AUTH_URL.length > 0;

export const LOCAL_AUTH_TOKEN_KEY = "rq_local_auth_token";
export const LOCAL_AUTH_REMEMBERED_KEY = "rq_local_auth_remembered";
export const LOCAL_AUTH_AUTO_LOGIN_KEY = "rq_local_auth_auto_login";
export const LOCAL_AUTH_PROVIDER_ID = "local";
