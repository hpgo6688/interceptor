import {
  LOCAL_AUTH_AUTO_LOGIN_KEY,
  LOCAL_AUTH_REMEMBERED_KEY,
} from "./config";

export interface RememberedCredentials {
  username: string;
  password: string;
}

const readStorage = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeStorage = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore
  }
};

const removeStorage = (key: string) => {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
};

export const getRememberedCredentials = (): RememberedCredentials | null => {
  const raw = readStorage(LOCAL_AUTH_REMEMBERED_KEY);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<RememberedCredentials>;
    if (typeof parsed.username === "string" && parsed.username && typeof parsed.password === "string" && parsed.password) {
      return { username: parsed.username, password: parsed.password };
    }
  } catch {
    // ignore malformed values
  }
  return null;
};

export const saveRememberedCredentials = (username: string, password: string) => {
  writeStorage(LOCAL_AUTH_REMEMBERED_KEY, JSON.stringify({ username, password }));
  enableRememberedAutoLogin();
};

export const clearRememberedCredentials = () => {
  removeStorage(LOCAL_AUTH_REMEMBERED_KEY);
  disableRememberedAutoLogin();
};

/** Auto-login is on whenever remembered credentials exist, unless the user signed out. */
export const isRememberedAutoLoginEnabled = (): boolean => {
  return readStorage(LOCAL_AUTH_AUTO_LOGIN_KEY) !== "0" && !!getRememberedCredentials();
};

export const enableRememberedAutoLogin = () => {
  writeStorage(LOCAL_AUTH_AUTO_LOGIN_KEY, "1");
};

export const disableRememberedAutoLogin = () => {
  writeStorage(LOCAL_AUTH_AUTO_LOGIN_KEY, "0");
};
