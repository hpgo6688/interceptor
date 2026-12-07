import { useEffect, useState } from "react";
import { STORAGE_KEYS, STORAGE_TYPE } from "../../../constants";

/** Written by the web app. See app/src/hooks/usePublishExtensionSession.ts. */
export interface ExtensionSessionContext {
  loggedIn: boolean;
  displayName: string | null;
  workspaceId: string | null;
  workspaceName: string | null;
  updatedAt?: number;
}

const isSessionContext = (value: unknown): value is ExtensionSessionContext => {
  return !!value && typeof value === "object" && typeof (value as ExtensionSessionContext).loggedIn === "boolean";
};

export const useExtensionSession = (): ExtensionSessionContext | null => {
  const [session, setSession] = useState<ExtensionSessionContext | null>(null);

  useEffect(() => {
    const storage = chrome.storage[STORAGE_TYPE];

    storage.get(STORAGE_KEYS.SESSION_CONTEXT, (records) => {
      const value = records?.[STORAGE_KEYS.SESSION_CONTEXT];
      setSession(isSessionContext(value) ? value : null);
    });

    const onChanged: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (changes, areaName) => {
      if (areaName !== STORAGE_TYPE || !(STORAGE_KEYS.SESSION_CONTEXT in changes)) {
        return;
      }
      const value = changes[STORAGE_KEYS.SESSION_CONTEXT].newValue;
      setSession(isSessionContext(value) ? value : null);
    };

    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, []);

  return session;
};
