import { useEffect, useRef } from "react";
import { useSelector } from "react-redux";
import { CONSTANTS as GLOBAL_CONSTANTS } from "@requestly/requestly-core";
import APP_CONSTANTS from "config/constants";
import Logger from "lib/logger";
import { clientStorageService } from "services/clientStorageService";
import { getAppMode, getAuthInitialization } from "store/selectors";
import { getUserAuthDetails } from "store/slices/global/user/selectors";
import { getActiveWorkspaceId, getWorkspaceById } from "store/slices/workspaces/selectors";
import { RootState } from "store/types";

/**
 * Snapshot the popup reads from extension storage.
 * Login and workspace switching stay in the web app; the popup only displays this.
 */
export interface ExtensionSessionContext {
  loggedIn: boolean;
  displayName: string | null;
  workspaceId: string | null;
  workspaceName: string | null;
  updatedAt: number;
}

const PRIVATE_WORKSPACE_NAME = "Private Workspace";
const SAVE_TIMEOUT_MS = 4000;

let publishSeq = 0;
let writeChain: Promise<void> = Promise.resolve();

const saveSession = (record: ExtensionSessionContext): Promise<void> => {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error("Extension session save timed out"));
    }, SAVE_TIMEOUT_MS);
    clientStorageService
      .saveStorageObject({ [APP_CONSTANTS.SESSION_CONTEXT]: record })
      .then(() => {
        window.clearTimeout(timer);
        resolve();
      })
      .catch((error) => {
        window.clearTimeout(timer);
        reject(error);
      });
  });
};

export const buildExtensionSessionContext = (input: {
  loggedIn: boolean;
  displayName: string | null;
  workspaceId: string | null;
  workspaceName: string | null;
}): Omit<ExtensionSessionContext, "updatedAt"> => {
  if (!input.loggedIn) {
    return {
      loggedIn: false,
      displayName: null,
      workspaceId: null,
      workspaceName: null,
    };
  }

  return {
    loggedIn: true,
    displayName: input.displayName,
    workspaceId: input.workspaceId,
    workspaceName: input.workspaceName || PRIVATE_WORKSPACE_NAME,
  };
};

/**
 * Writes the signed-in account and active workspace into extension storage
 * whenever either changes. The popup reads that record and does not log in itself.
 */
export const usePublishExtensionSession = () => {
  const appMode = useSelector(getAppMode);
  const authReady = useSelector(getAuthInitialization);
  const user = useSelector(getUserAuthDetails);
  const activeWorkspaceId = useSelector(getActiveWorkspaceId);
  const activeWorkspace = useSelector((state: RootState) =>
    activeWorkspaceId ? getWorkspaceById(activeWorkspaceId)(state) : undefined
  );
  const lastWritten = useRef("");

  const loggedIn = !!user?.loggedIn;
  const displayName = user?.details?.profile?.displayName || user?.details?.username || null;
  const workspaceName = activeWorkspace?.name ?? null;
  // A persisted workspace id can be set before the workspace list arrives.
  // Skip that frame so the popup is not briefly labeled as the private workspace.
  const workspacePending = loggedIn && !!activeWorkspaceId && !activeWorkspace;

  useEffect(() => {
    if (!authReady || appMode !== GLOBAL_CONSTANTS.APP_MODES.EXTENSION || workspacePending) {
      return;
    }

    const snapshot = buildExtensionSessionContext({
      loggedIn,
      displayName,
      workspaceId: activeWorkspaceId ?? null,
      workspaceName,
    });
    const serialized = JSON.stringify(snapshot);
    if (lastWritten.current === serialized) {
      return;
    }

    const seq = ++publishSeq;
    let cancelled = false;

    // Saves run one after another so an older snapshot cannot overwrite a newer one.
    writeChain = writeChain
      .catch(() => undefined)
      .then(async () => {
        if (cancelled || seq !== publishSeq) return;

        const record: ExtensionSessionContext = { ...snapshot, updatedAt: Date.now() };
        for (let attempt = 0; attempt < 3; attempt++) {
          if (cancelled || seq !== publishSeq) return;
          try {
            await saveSession(record);
            if (!cancelled && seq === publishSeq) {
              lastWritten.current = serialized;
            }
            return;
          } catch (error) {
            if (cancelled || seq !== publishSeq) return;
            if (attempt === 2) {
              lastWritten.current = "";
              Logger.log("[usePublishExtensionSession] Could not save session", error);
              return;
            }
            await new Promise((resolve) => setTimeout(resolve, 600));
          }
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeWorkspaceId, appMode, authReady, displayName, loggedIn, workspaceName, workspacePending]);
};
