import React, { useCallback, useEffect, useState } from "react";
import { useDispatch } from "react-redux";
import { Checkbox } from "antd";
import { RQButton } from "lib/design-system-v2/components";
import { AuthFormInput } from "features/onboarding/screens/auth/components/RQAuthCard/components/AuthFormInput/AuthFormInput";
import { toast } from "utils/Toast";
import { LocalAuthError, loginWithUsername, registerWithUsername } from "./api";
import {
  clearRememberedCredentials,
  getRememberedCredentials,
  saveRememberedCredentials,
} from "./rememberedCredentials";
import { startLocalSession } from "./session";
import "./localAuthCard.scss";

type Mode = "login" | "register";

interface LocalAuthCardProps {
  defaultMode?: Mode;
  onSuccess: () => void;
}

const USERNAME_PATTERN = /^[A-Za-z0-9_.-]{3,32}$/;
const MIN_PASSWORD_LENGTH = 8;

const getErrorMessage = (error: unknown): string => {
  if (error instanceof LocalAuthError) {
    switch (error.code) {
      case "INVALID_CREDENTIALS":
        return "Invalid username or password.";
      case "ACCOUNT_LOCKED":
        return "Too many failed attempts. Please try again in a few minutes.";
      case "USERNAME_TAKEN":
        return "This username is already taken.";
      default:
        return error.message;
    }
  }
  return "Something went wrong. Please try again.";
};

const showNotAvailable = (method: string) => {
  toast.info(`${method} is not available yet. Use your username and password.`, 3);
};

export const LocalAuthCard: React.FC<LocalAuthCardProps> = ({ defaultMode = "login", onSuccess }) => {
  const dispatch = useDispatch();
  const [mode, setMode] = useState<Mode>(defaultMode);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [rememberPassword, setRememberPassword] = useState(true);
  const [isLoading, setIsLoading] = useState(false);

  const isRegister = mode === "register";

  useEffect(() => {
    const saved = getRememberedCredentials();
    if (!saved) return;
    setUsername(saved.username);
    setPassword(saved.password);
    setRememberPassword(true);
  }, []);

  const handleSubmit = useCallback(async () => {
    const name = username.trim();

    if (isRegister) {
      if (!USERNAME_PATTERN.test(name)) {
        toast.error("Username must be 3-32 characters: letters, numbers, '_', '.' or '-'.");
        return;
      }
      if (password.length < MIN_PASSWORD_LENGTH) {
        toast.error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
        return;
      }
      if (password !== confirmPassword) {
        toast.error("Passwords do not match.");
        return;
      }
    } else if (!name || !password) {
      toast.error("Please enter your username and password.");
      return;
    }

    setIsLoading(true);
    try {
      const session = isRegister
        ? await registerWithUsername(name, password)
        : await loginWithUsername(name, password);
      if (rememberPassword) {
        saveRememberedCredentials(name, password);
      } else {
        clearRememberedCredentials();
      }
      startLocalSession(dispatch, session);
      toast.success(isRegister ? "Account created" : `Welcome back, ${session.user.displayName}`);
      onSuccess();
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setIsLoading(false);
    }
  }, [username, password, confirmPassword, isRegister, rememberPassword, dispatch, onSuccess]);

  const switchMode = () => {
    setMode(isRegister ? "login" : "register");
    setPassword("");
    setConfirmPassword("");
  };

  return (
    <div className="enter-email-card">
      <div className="onboarding-card-title">{isRegister ? "Create your account" : "Sign in to your account"}</div>
      <div style={{ marginTop: "16px" }}>
        <AuthFormInput
          id="local-auth-username"
          label="Username"
          placeholder="your_username"
          autoFocus
          value={username}
          onValueChange={setUsername}
          onPressEnter={handleSubmit}
        />
      </div>
      <div style={{ marginTop: "12px" }}>
        <AuthFormInput
          id="local-auth-password"
          label="Password"
          placeholder={isRegister ? `At least ${MIN_PASSWORD_LENGTH} characters` : "Your password"}
          type="password"
          value={password}
          onValueChange={setPassword}
          onPressEnter={handleSubmit}
        />
      </div>
      {isRegister && (
        <div style={{ marginTop: "12px" }}>
          <AuthFormInput
            id="local-auth-confirm-password"
            label="Confirm password"
            placeholder="Repeat your password"
            type="password"
            value={confirmPassword}
            onValueChange={setConfirmPassword}
            onPressEnter={handleSubmit}
          />
        </div>
      )}
      <div className="local-auth-remember">
        <Checkbox checked={rememberPassword} onChange={(e) => setRememberPassword(e.target.checked)}>
          Remember password and sign in automatically
        </Checkbox>
      </div>
      <RQButton
        loading={isLoading}
        disabled={!username || !password}
        size="large"
        type="primary"
        block
        style={{ marginTop: "16px" }}
        onClick={handleSubmit}
      >
        {isRegister ? "Create account" : "Sign in"}
      </RQButton>
      <div style={{ marginTop: "16px", textAlign: "center", color: "#8c8c8c", fontSize: 12 }}>or</div>
      <RQButton block size="large" style={{ marginTop: "12px" }} onClick={() => showNotAvailable("Google sign-in")}>
        Continue with Google
      </RQButton>
      <RQButton block size="large" style={{ marginTop: "8px" }} onClick={() => showNotAvailable("SSO sign-in")}>
        Continue with SSO
      </RQButton>
      <div className="enter-email-card-footer" style={{ textAlign: "center" }}>
        {isRegister ? "Already have an account? " : "Don't have an account? "}
        <a onClick={switchMode}>{isRegister ? "Sign in" : "Create one"}</a>
        <div style={{ marginTop: 8 }}>
          Your account is stored locally. There is no email, so a lost password cannot be recovered.
        </div>
      </div>
    </div>
  );
};
