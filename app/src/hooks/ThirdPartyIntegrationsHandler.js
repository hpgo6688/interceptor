import { useCallback, useEffect } from "react";
import { initIntegrations } from "modules/analytics";
import { useDispatch } from "react-redux";
import { getUser } from "backend/user/getUser";
import { onLocalAuthStateChanged } from "features/localAuth";

const ThirdPartyIntegrationsHandler = () => {
  const dispatch = useDispatch();
  const stableDispatch = useCallback(dispatch, [dispatch]);

  useEffect(() => {
    return onLocalAuthStateChanged(async (user) => {
      if (user) {
        // Local accounts have no email, so there is no email type.
        const userDetails = await getUser(user.uid).catch(() => null);
        const browserstackId = userDetails?.browserstackId ?? "";
        initIntegrations({ ...user, emailType: null, browserstackId }, stableDispatch);
      } else {
        initIntegrations(user, stableDispatch);
      }
    });
  }, [stableDispatch]);
};

export default ThirdPartyIntegrationsHandler;
