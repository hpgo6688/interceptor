import React, { ComponentType } from "react";
import { useSelector } from "react-redux";
// UTILS
import { getUserAuthDetails } from "store/slices/global/user/selectors";
// SUB COMPONENTS
import LoginRequiredCTA from "../LoginRequiredCTA";

interface Props<P = {}> {
  component: ComponentType<P>;
  // Premium gating removed: `premiumRequired` and `premiumMessage` are accepted but ignored.
  premiumRequired?: boolean;
  premiumMessage?: string;
  routeSrc?: string;
  hardRedirect?: boolean;
}

function ProtectedRoute<P>({
  component: Component,
  premiumRequired: _premiumRequired,
  premiumMessage: _premiumMessage,
  routeSrc,
  hardRedirect = false,
  ...rest
}: Props<P> & Partial<P>) {
  // Global State
  const user = useSelector(getUserAuthDetails);

  return (
    <React.Fragment>
      {user.loggedIn ? (
        <Component {...(rest as P)} />
      ) : (
        <>
          <LoginRequiredCTA src={routeSrc} hardRedirect={hardRedirect} />
        </>
      )}
    </React.Fragment>
  );
}

export default ProtectedRoute;
