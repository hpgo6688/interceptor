// Account helpers: profile and sync state stored in the backend tree (services/backend/database),
// and the signed-in local user (see features/localAuth).
//
// Sign-in methods other than username and password (Google, Apple, GitHub, SSO, email link,
// password reset, email sign-up) are not available yet. Their functions keep the same names and
// reject with errorCode "NOT_AVAILABLE", so callers show their usual error message.
import { getDatabase, ref, update, onValue, remove, get, set, child } from "services/backend/database";
import { sanitizeDataForBackend } from "utils/Misc";
import Logger from "lib/logger";
import APP_CONSTANTS from "config/constants";
import { clientStorageService } from "services/clientStorageService";
import { getUserProfilePath } from "utils/db/UserModel";
import { clearLocalSession, getLocalUser } from "features/localAuth/session";
import { LOCAL_AUTH_PROVIDER_ID } from "features/localAuth/config";

export const NOT_AVAILABLE = "NOT_AVAILABLE";

const dummyUserImg = "https://www.gravatar.com/avatar/00000000000000000000000000000000?d=mp&f=y";

/** @returns {(...args: any[]) => Promise<any>} */
const notAvailable = (method) => (..._args) =>
  /** @type {Promise<any>} */ (
    Promise.reject({
      status: false,
      errorCode: NOT_AVAILABLE,
      msg: `${method} is not available yet`,
    })
  );

export const signUp = notAvailable("Sign up with email");
export const sendEmailLinkForSignin = notAvailable("Email sign-in link");
export const emailSignIn = notAvailable("Sign in with email");
export const forgotPassword = notAvailable("Password reset");
export const verifyOobCode = notAvailable("Password reset");
export const resetPassword = notAvailable("Password reset");
export const handleCustomGoogleSignIn = notAvailable("Google sign-in");
export const googleSignIn = notAvailable("Google sign-in");
export const googleSignInDesktopApp = notAvailable("Google sign-in");
export const appleSignIn = notAvailable("Apple sign-in");
export const authorizeWithGithub = notAvailable("GitHub sign-in");
export const signInWithEmailLink = notAvailable("Email sign-in link");
export const loginWithSSO = notAvailable("SSO sign-in");

/** Profile object shaped like the one the rest of the app expects, for a signed-in local user. */
export function toAccountProfile(user) {
  return {
    uid: user.uid,
    email: "",
    displayName: user.displayName || user.username || "User",
    photoURL: dummyUserImg,
    isEmailVerified: false,
    providerId: LOCAL_AUTH_PROVIDER_ID,
  };
}

export function getAuthData(user) {
  if (!user) return null;
  return toAccountProfile(user);
}

export function checkUserAuthState(callback) {
  const user = getLocalUser();
  callback.call(null, user ? getAuthData(user) : null);
}

export async function checkUserBackupState(uid) {
  const database = getDatabase();
  const userProfileRef = ref(database, `users/${uid}/profile`);
  let backupStatus = false;

  const profile = (await get(child(userProfileRef, "/"))).toJSON();
  if (!profile) {
    return false;
  }

  if (profile.isBackupEnabled === undefined) {
    await update(userProfileRef, { isBackupEnabled: true });
    backupStatus = true;
  } else {
    backupStatus = profile.isBackupEnabled;
  }
  return backupStatus;
}

/* Syncing is not enable when storage is remote */
export async function getOrUpdateUserSyncState(uid, appMode) {
  const database = getDatabase();
  const userProfileRef = ref(database, getUserProfilePath(uid));
  let syncStatus = null;

  const profile = (await get(child(userProfileRef, "/"))).toJSON();

  if (profile) {
    if (profile.isSyncEnabled === undefined) {
      await update(userProfileRef, { isSyncEnabled: true });
      syncStatus = true;
    } else {
      syncStatus = profile.isSyncEnabled;
      // Optional - Just in case!
      if (!syncStatus) await clientStorageService.removeStorageObjects([APP_CONSTANTS.LAST_SYNC_TARGET]);
    }
  } else {
    // Profile has not been created yet. Retry shortly.
    setTimeout(() => {
      getOrUpdateUserSyncState(uid, appMode);
    }, 2000);
  }

  return syncStatus;
}

export function getNodeRef(pathArray) {
  const database = getDatabase();
  return ref(database, pathArray?.join("/"));
}

export function getValue(pathArray, callback) {
  const nodeRef = getNodeRef(pathArray);
  const unsubscribe = onValue(
    nodeRef,
    (snapshot) => {
      unsubscribe?.();
      callback.call(null, snapshot.val());
    },
    () => callback.call(null, null)
  );
}

export function getValueAsPromise(pathArray) {
  return new Promise((resolve) => getValue(pathArray, resolve));
}

export function setValue(pathArray, value) {
  const nodeRef = getNodeRef(pathArray);
  value = sanitizeDataForBackend(value);
  return set(nodeRef, value);
}

export function updateValue(pathArray, value, callback) {
  const nodeRef = getNodeRef(pathArray);
  value = sanitizeDataForBackend(value);
  update(nodeRef, value).then(() => callback());
}

export function updateValueAsPromise(pathArray, value) {
  return new Promise((resolve) => updateValue(pathArray, value, resolve));
}

export function removeValue(pathArray, callback) {
  const nodeRef = getNodeRef(pathArray);
  remove(nodeRef).then(() => callback());
}

export function removeValueAsPromise(pathArray) {
  return new Promise((resolve) => removeValue(pathArray, resolve));
}

export async function signOut() {
  clearLocalSession();
}

/**
 * Updates the display name and photo of the signed-in account's profile node.
 * @param {Object} data - Fields to update, e.g. { displayName, photoURL }.
 * @returns {Promise<{ success: boolean }>}
 */
export async function updateUserAccount(data) {
  const user = getLocalUser();
  if (!user) return { success: false };
  await update(ref(getDatabase(), getUserProfilePath(user.uid)), data);
  return { success: true };
}
