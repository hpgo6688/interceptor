import { submitAttrUtil } from "./AnalyticsUtils";
import DataStoreUtils from "./DataStoreUtils";
import { getDateString } from "./DateTimeUtils";
import APP_CONSTANTS from "config/constants";
import Logger from "lib/logger";

const TRACKING = APP_CONSTANTS.GA_EVENTS;

/**
 * Email verification is not used: accounts are username and password only.
 * Accounts created before this change are treated as verified.
 * @param {string} userId - user Id
 * @returns {Promise<boolean>} - whether the account is verified
 */
export const isEmailVerified = (userId) => {
  if (!userId) return Promise.resolve(false);
  return DataStoreUtils.getValue(["customProfile", userId, "signup"])
    .then(async (data) => {
      if (!data) {
        await setEmailVerified(userId, true);
        return true;
      } else return data.emailVerified;
    })
    .catch((err) => Logger.log(err));
};

export const setEmailVerified = async (userId, value) => {
  submitAttrUtil(TRACKING.ATTR.EMAIL_VERIFIED, value);
  return DataStoreUtils.updateValueAsPromise(["customProfile", userId, "signup"], {
    emailVerified: value,
  });
};

// Intended to only be called on account creation
export const setSignupDate = (userId, date) => {
  if (!date) {
    date = new Date();
  }
  const dateStr = getDateString(date);
  submitAttrUtil(TRACKING.ATTR.SIGNUP_DATE, dateStr);
  return DataStoreUtils.setValue(["customProfile", userId, "signup"], {
    signup_date: dateStr,
  });
};

/** Email verification is not available: accounts have no email address. */
export const sendVerificationEmail = () =>
  Promise.reject({ status: false, errorCode: "NOT_AVAILABLE", msg: "Email verification is not available" });

export const resendVerificationEmailHandler = async () => {
  Logger.log("[AuthUtils] Email verification is not available");
};

export const checkVerificationCode = () =>
  Promise.reject({ status: false, errorCode: "NOT_AVAILABLE", msg: "Email verification is not available" });

/** Nothing to reload: the local account state is held in memory and in the stored session. */
export const reloadAuth = () => Promise.resolve();
