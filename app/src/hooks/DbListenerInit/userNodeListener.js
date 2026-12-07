import { onValue } from "services/backend/database";
import Logger from "lib/logger";
import { getNodeRef } from "../../actions/AccountActions";
import { globalActions } from "store/slices/global/slice";
import { getUser } from "backend/user/getUser";

const userNodeListener = (dispatch, uid) => {
  if (uid) {
    try {
      const userNodeRef = getNodeRef(["users", uid, "profile"]);
      onValue(userNodeRef, async (snapshot) => {
        const userDetails = snapshot.val();
        if (userDetails) {
          getUser(uid).then((profile) => {
            // Always keep uid — RTDB profile is often just { isSyncEnabled }
            // and must not replace the signed-in identity.
            dispatch(
              globalActions.updateUserProfile({
                userProfile: {
                  uid,
                  ...(userDetails ?? {}),
                  ...(profile
                    ? {
                        displayName: profile.displayName,
                        isEmailVerified: profile.isVerified || userDetails.isEmailVerified,
                      }
                    : {}),
                },
              })
            );
          });

          // set isSyncEnabled in window so that it can be used in storageService
          window.isSyncEnabled = userDetails.isSyncEnabled || null;
        }
      });
    } catch (e) {
      Logger.log(e);
    }
  }
};

export default userNodeListener;
