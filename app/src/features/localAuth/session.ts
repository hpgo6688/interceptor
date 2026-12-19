import { Dispatch } from "@reduxjs/toolkit";
import { globalActions } from "store/slices/global/slice";
import Logger from "lib/logger";
import { LocalAuthSession, LocalAuthUser, LocalAuthError, fetchCurrentUser, loginWithUsername } from "./api";
import { LOCAL_AUTH_PROVIDER_ID, LOCAL_AUTH_TOKEN_KEY, isLocalAuthEnabled } from "./config";
import { resetRealtimeConnections } from "services/backend/realtime";
import {
  clearRememberedCredentials,
  disableRememberedAutoLogin,
  getRememberedCredentials,
  isRememberedAutoLoginEnabled,
} from "./rememberedCredentials";

let currentUser: LocalAuthUser | null = null;
const listeners = new Set<(user: LocalAuthUser | null) => void>();

/** The signed-in local account, or null. Replaces the old SDK currentUser lookup. */
export const getLocalUser = (): LocalAuthUser | null => currentUser;

/** Calls listener with the user on every sign-in and sign-out. Returns the unsubscribe function. */
export const onLocalUserChange = (listener: (user: LocalAuthUser | null) => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const setCurrentUser = (user: LocalAuthUser | null) => {
  currentUser = user;
  listeners.forEach((listener) => listener(user));
};

export const getLocalAuthToken = (): string | null => {
  try {
    return localStorage.getItem(LOCAL_AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
};

export const hasLocalSession = (): boolean => isLocalAuthEnabled() && !!getLocalAuthToken();

const clearLocalAuthToken = () => {
  try {
    localStorage.removeItem(LOCAL_AUTH_TOKEN_KEY);
  } catch {
    // ignore
  }
};

/** Puts a local account into the global user state, mirroring what AuthHandler does for Backend users. */
export const applyLocalUser = (dispatch: Dispatch, user: LocalAuthUser) => {
  window.uid = user.uid;
  localStorage.setItem("__rq_uid", user.uid);
  // Local accounts have no cloud sync/backup.
  window.isSyncEnabled = false;
  window.keySetDoneisSyncEnabled = true;
  setCurrentUser(user);
  // Realtime connections carry the token, so reopen them for the new identity.
  resetRealtimeConnections();

  dispatch(
    globalActions.updateUserInfo({
      loggedIn: true,
      details: {
        profile: {
          uid: user.uid,
          email: "",
          displayName: user.displayName || user.username,
          isEmailVerified: false,
          photoURL: "",
          providerId: LOCAL_AUTH_PROVIDER_ID,
        },
        username: user.username,
        isLoggedIn: true,
        isSyncEnabled: false,
        isBackupEnabled: false,
        // Premium restrictions are removed for local accounts.
        isPremium: true,
      },
    })
  );
  dispatch(globalActions.updateInitializations({ initType: "auth", initValue: true }));
};

/** Persists a freshly issued session (after register/login) and updates the app state. */
export const startLocalSession = (dispatch: Dispatch, session: LocalAuthSession) => {
  localStorage.setItem(LOCAL_AUTH_TOKEN_KEY, session.token);
  applyLocalUser(dispatch, session.user);
};

/**
 * Restores a previous local session from the stored token.
 * Resolves true when a user was restored. An invalid/expired token is discarded;
 * a network failure keeps the token so the user stays signed in next time the server is up.
 */
export const restoreLocalSession = async (dispatch: Dispatch): Promise<boolean> => {
  const token = getLocalAuthToken();
  if (!isLocalAuthEnabled() || !token) return false;

  try {
    const { user } = await fetchCurrentUser(token);
    applyLocalUser(dispatch, user);
    return true;
  } catch (e) {
    if (e instanceof LocalAuthError && e.status === 401) {
      clearLocalAuthToken();
    } else {
      Logger.log("[LocalAuth] Could not restore session", e);
    }
    return false;
  }
};

/**
 * Signs in with remembered username/password when the previous session is gone.
 * Skipped after an explicit sign-out so logout is not immediately undone.
 */
export const autoLoginWithRememberedCredentials = async (dispatch: Dispatch): Promise<boolean> => {
  if (!isLocalAuthEnabled() || !isRememberedAutoLoginEnabled()) return false;

  const credentials = getRememberedCredentials();
  if (!credentials) return false;

  try {
    const session = await loginWithUsername(credentials.username, credentials.password);
    startLocalSession(dispatch, session);
    return true;
  } catch (e) {
    if (e instanceof LocalAuthError && (e.status === 401 || e.code === "INVALID_CREDENTIALS")) {
      clearRememberedCredentials();
    } else {
      Logger.log("[LocalAuth] Could not auto-login with remembered credentials", e);
    }
    return false;
  }
};

/** Restores the stored token, then falls back to remembered credentials. */
export const restoreLocalSessionOrAutoLogin = async (dispatch: Dispatch): Promise<boolean> => {
  if (await restoreLocalSession(dispatch)) return true;
  return autoLoginWithRememberedCredentials(dispatch);
};

/** Forgets the local session without touching redux. */
export const clearLocalSession = () => {
  clearLocalAuthToken();
  // Keep remembered credentials for the login form, but do not sign the user back in.
  disableRememberedAutoLogin();
  setCurrentUser(null);
  window.uid = undefined;
  window.isSyncEnabled = undefined;
  localStorage.removeItem("__rq_uid");
  resetRealtimeConnections();
};

export const endLocalSession = (dispatch: Dispatch) => {
  clearLocalSession();
  dispatch(globalActions.updateUserInfo({ loggedIn: false, details: undefined }));
};

/** Same contract as Backend onAuthStateChanged: calls back now with the current user, then on each change. */
export const onLocalAuthStateChanged = (listener: (user: LocalAuthUser | null) => void): (() => void) => {
  listener(currentUser);
  return onLocalUserChange(listener);
};
