import React from "react";

/**
 * Sign-in handoff from the web app to the desktop app used Backend custom tokens.
 * It is not available with the local backend yet.
 */
const LoginHandler: React.FC = () => {
  return (
    <div style={{ padding: 32, textAlign: "center" }}>
      Signing in from the desktop app is not available yet. Sign in with your username and password instead.
    </div>
  );
};

export default LoginHandler;
