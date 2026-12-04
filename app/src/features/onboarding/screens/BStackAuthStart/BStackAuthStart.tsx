import { useEffect, useRef } from "react";
import { useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import { getAppMode } from "store/selectors";
import { getUserAuthDetails } from "store/slices/global/user/selectors";
import { Spin } from "antd";
import { LoadingOutlined } from "@ant-design/icons";
import { redirectToHome } from "utils/RedirectionUtils";
import { setRedirectMetadata } from "features/onboarding/utils";
import "./bstackAuthStart.scss";

// Local web app (Vite dev server). /start skips the BrowserStack OAuth flow and lands here.
const LOCAL_WEB_APP_URL = "http://localhost:41237";

export const BStackAuthStart = () => {
  const navigate = useNavigate();

  const appMode = useSelector(getAppMode);
  const user = useSelector(getUserAuthDetails);

  const params = useRef(new URLSearchParams(window.location.search));

  useEffect(() => {
    const redirectURI = params.current.get("redirectURI");
    if (redirectURI) {
      setRedirectMetadata({ source: "browserstack_auth_start", redirectURL: redirectURI });
    }
    if (user.loggedIn) {
      redirectToHome(appMode, navigate);
      return;
    }
    window.location.replace(LOCAL_WEB_APP_URL);
  }, [user.loggedIn, navigate, appMode]);

  return (
    <div className="rq-bstack-auth-start-view">
      <div className="rq-bstack-auth-start-view__content">
        <div className="rq-bstack-auth-start-view__content-title">
          {" "}
          <Spin indicator={<LoadingOutlined spin />} />
          Redirecting...
        </div>
        <div className="rq-bstack-auth-start-view__content-description">
          Please wait while we are getting things ready for you.
        </div>
      </div>
    </div>
  );
};
