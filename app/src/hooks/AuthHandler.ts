import React, { useEffect, useMemo } from "react";
import { useDispatch, useSelector } from "react-redux";
import { toAccountProfile } from "actions/AccountActions";
import { globalActions } from "store/slices/global/slice";
import { submitAttrUtil } from "utils/AnalyticsUtils";
import { getAppMode, getAppOnboardingDetails } from "store/selectors";
import { getPlanName, isPremiumUser } from "utils/PremiumUtils";
import Logger from "lib/logger";
import { getUserSubscription } from "backend/user/userSubscription";
import { preparePlan } from "./DbListenerInit/userSubscriptionDocListener";
import APP_CONSTANTS from "config/constants";
import { getUser } from "backend/user/getUser";
import { getAndUpdateInstallationDate } from "utils/Misc";
import moment from "moment";
import { LocalAuthUser, onLocalAuthStateChanged, restoreLocalSessionOrAutoLogin } from "features/localAuth";

const TRACKING = APP_CONSTANTS.GA_EVENTS;
let hasAuthHandlerBeenSet = false;

/**
 * Keeps the redux user state in sync with the local (username and password) account.
 * Local accounts have no email, no cloud sync and no backup, so those flags stay off.
 */
const AuthHandler: React.FC<{}> = () => {
  const dispatch = useDispatch();
  const appMode = useSelector(getAppMode);
  const onboardingDetails = useSelector(getAppOnboardingDetails);
  const onboardingFullName = useMemo(() => onboardingDetails?.fullName, [onboardingDetails]);

  useEffect(() => {
    if (hasAuthHandlerBeenSet) return;
    hasAuthHandlerBeenSet = true;

    const loadAccount = async (user: LocalAuthUser) => {
      Logger.time("AuthHandler");
      window.uid = user.uid;
      localStorage.setItem("__rq_uid", user.uid);

      let planDetails = preparePlan();
      try {
        planDetails = preparePlan(await getUserSubscription(user.uid));
      } catch (e) {
        Logger.log("[AuthHandler] Could not load subscription", e);
      }

      dispatch(
        globalActions.updateUserInfo({
          loggedIn: true,
          details: {
            profile: toAccountProfile(user),
            isLoggedIn: true,
            planDetails: {
              ...planDetails,
              planName: getPlanName(planDetails),
            },
            isBackupEnabled: false,
            isSyncEnabled: false,
            isPremium: isPremiumUser(planDetails),
            emailType: undefined,
          },
        })
      );
      dispatch(globalActions.updateInitializations({ initType: "auth", initValue: true }));

      const userName = user.displayName !== "User" ? user.displayName : onboardingFullName;
      submitAttrUtil(TRACKING.ATTR.DISPLAY_NAME, userName);
      submitAttrUtil(TRACKING.ATTR.IS_PREMIUM, isPremiumUser(planDetails));

      getUser(user.uid)
        .then((userData) => {
          if (userData?.signupTs) {
            const signupDate = moment(userData.signupTs);
            submitAttrUtil(TRACKING.ATTR.DAYS_SINCE_SIGNUP, moment().diff(signupDate, "days"));
          }
          if (userData?.username) {
            dispatch(globalActions.updateUsername({ username: userData.username }));
          }
          if (userData?.metadata) {
            dispatch(globalActions.updateUserMetadata(userData.metadata));
          }
        })
        .catch((error) => Logger.log("[AuthHandler] Could not load user document", error));

      getAndUpdateInstallationDate(appMode, false, true).then((install_date) => {
        if (install_date) {
          const installDate = moment(install_date);
          submitAttrUtil(TRACKING.ATTR.DAYS_SINCE_INSTALL, moment().diff(installDate, "days"));
        }
      });
      Logger.timeEnd("AuthHandler");
    };

    const logOut = () => {
      // No account signed in: unset window state and report logged-out to redux.
      window.uid = undefined;
      window.isSyncEnabled = undefined;
      window.keySetDoneisSyncEnabled = true;
      localStorage.removeItem("__rq_uid");
      const planDetails = preparePlan();
      dispatch(
        globalActions.updateUserInfo({
          loggedIn: false,
          details: planDetails ? { planDetails, isPremium: isPremiumUser(planDetails) } : null,
        })
      );
      dispatch(globalActions.updateInitializations({ initType: "auth", initValue: true }));
    };

    onLocalAuthStateChanged(async (user) => {
      if (user) {
        await loadAccount(user);
        return;
      }
      // No account in memory yet: try the stored session, then remembered credentials.
      if (await restoreLocalSessionOrAutoLogin(dispatch)) return;
      logOut();
    });
  }, [dispatch, appMode, onboardingFullName]);

  return null;
};

export default AuthHandler;
