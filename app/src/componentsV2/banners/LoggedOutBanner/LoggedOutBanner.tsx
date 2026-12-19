import { useEffect, useMemo } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useLocation } from "react-router-dom";
import { RQButton } from "lib/design-system-v2/components";
import APP_CONSTANTS from "config/constants";
import { SOURCE } from "modules/analytics/events/common/constants";
import { getAuthInitialization } from "store/selectors";
import { getUserAuthDetails } from "store/slices/global/user/selectors";
import { globalActions } from "store/slices/global/slice";
import "./loggedOutBanner.scss";

const AUTH_PATHS = Object.values(APP_CONSTANTS.PATHS.AUTH)
  .map((path) => (path as { ABSOLUTE?: string })?.ABSOLUTE)
  .filter(Boolean);

export const LoggedOutBanner = () => {
  const dispatch = useDispatch();
  const location = useLocation();
  const user = useSelector(getUserAuthDetails);
  const isAuthInitialized = useSelector(getAuthInitialization);

  const isAuthPage = useMemo(
    () => AUTH_PATHS.some((path) => location.pathname === path || location.pathname.startsWith(`${path}/`)),
    [location.pathname]
  );

  const isVisible = isAuthInitialized && !user?.loggedIn && !isAuthPage;

  useEffect(() => {
    if (!isVisible) return;
    dispatch(globalActions.updateIsAppBannerVisible(true));
    return () => {
      dispatch(globalActions.updateIsAppBannerVisible(false));
    };
  }, [dispatch, isVisible]);

  if (!isVisible) return null;

  return (
    <div className="logged-out-banner">
      <span className="logged-out-banner-text">You are not signed in. Sign in to use your account and workspaces.</span>
      <RQButton
        type="primary"
        size="small"
        className="logged-out-banner-btn"
        onClick={() => {
          dispatch(
            globalActions.toggleActiveModal({
              modalName: "authModal",
              newValue: true,
              newProps: {
                authMode: APP_CONSTANTS.AUTH.ACTION_LABELS.LOG_IN,
                redirectURL: window.location.href,
                eventSource: SOURCE.NAVBAR,
              },
            })
          );
        }}
      >
        Sign in
      </RQButton>
    </div>
  );
};
