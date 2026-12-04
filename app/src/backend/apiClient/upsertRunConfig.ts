import { getFirestore, Timestamp, doc, getDoc, setDoc } from "services/backend/firestore";
import { RQAPI } from "features/apiClient/types";
import { ResponsePromise } from "backend/types";
import * as Sentry from "@sentry/react";
import { APIS_NODE, RUN_CONFIGS_NODE } from "./constants";
import { SavedRunConfig, SavedRunConfigRecord } from "features/apiClient/commands/collectionRunner/types";

export async function upsertRunConfig(
  collectionId: RQAPI.ApiClientRecord["collectionId"],
  runConfig: SavedRunConfig
): ResponsePromise<SavedRunConfig> {
  const result = await _upsertRunConfigInBackend(collectionId, runConfig);
  return result;
}

async function _upsertRunConfigInBackend(
  collectionId: RQAPI.ApiClientRecord["collectionId"],
  runConfig: SavedRunConfig
): ResponsePromise<SavedRunConfig> {
  try {
    if (!collectionId) {
      throw new Error("Collection ID is required to upsert run config");
    }

    const db = getFirestore();
    const docRef = doc(db, APIS_NODE, collectionId, RUN_CONFIGS_NODE, runConfig.id);

    const timeStamp = Timestamp.now().toMillis();
    const updatedRunConfig = {
      ...runConfig,
      updatedTs: timeStamp,
    } as Partial<SavedRunConfigRecord>;

    const snapshot = await getDoc(docRef);
    if (!snapshot.exists()) {
      updatedRunConfig.createdTs = timeStamp;
    }

    await setDoc(docRef, updatedRunConfig, { merge: true });
    return { success: true, data: { ...runConfig, id: runConfig.id } };
  } catch (e) {
    Sentry.captureException(e, {
      extra: { collectionId, runConfigToUpdate: runConfig },
    });

    return {
      success: false,
      data: null,
      error: {
        type: "INTERNAL_SERVER_ERROR",
        message: "Something went wrong!",
      },
    };
  }
}
