import { LOCAL_AUTH_URL } from "./config";

export interface LocalAuthUser {
  uid: string;
  username: string;
  displayName: string;
  createdAt: string;
}

export interface LocalAuthSession {
  token: string;
  user: LocalAuthUser;
}

const REQUEST_TIMEOUT_MS = 8000;

export class LocalAuthError extends Error {
  constructor(public code: string, message: string, public status: number) {
    super(message);
    this.name = "LocalAuthError";
  }
}

const request = async <T>(path: string, init: RequestInit = {}, token?: string): Promise<T> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(`${LOCAL_AUTH_URL}/api/auth${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
  } catch {
    throw new LocalAuthError("NETWORK_ERROR", "Cannot reach the local auth server. Is it running?", 0);
  } finally {
    clearTimeout(timer);
  }

  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new LocalAuthError(body?.code ?? "UNKNOWN", body?.message ?? "Request failed", response.status);
  }
  return body as T;
};

export const registerWithUsername = (username: string, password: string, displayName?: string) =>
  request<LocalAuthSession>("/register", {
    method: "POST",
    body: JSON.stringify({ username, password, displayName }),
  });

export const loginWithUsername = (username: string, password: string) =>
  request<LocalAuthSession>("/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });

export const fetchCurrentUser = (token: string) => request<{ user: LocalAuthUser }>("/me", {}, token);
