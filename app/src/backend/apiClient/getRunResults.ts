import { collection, getDocs, getFirestore } from "services/backend/firestore";
import { RQAPI } from "features/apiClient/types";
import * as Sentry from "@sentry/react";
import { ResponsePromise } from "../types";
import { APIS_NODE, RUN_RESULT_NODE } from "./constants";
import {
  Iteration,
  IterationDetails,
  RunResult,
  SavedRunResult,
} from "features/apiClient/store/collectionRunResult/runResult.store";

export async function getRunResults(collectionId: RQAPI.ApiClientRecord["collectionId"]): ResponsePromise<RunResult[]> {
  const result = await _getRunResultsFromBackend(collectionId);
  return result;
}

async function _getRunResultsFromBackend(
  collectionId: RQAPI.ApiClientRecord["collectionId"]
): ResponsePromise<RunResult[]> {
  try {
    if (!collectionId) {
      throw new Error("Collection ID is required");
    }

    const db = getFirestore();
    const collectionRef = collection(db, APIS_NODE, collectionId, RUN_RESULT_NODE);
    const snapshot = await getDocs(collectionRef);

    const runResults: RunResult[] = [];
    snapshot.docs.forEach((doc) => {
      const data = doc.data() as Omit<SavedRunResult, "id">;
      const runResultMap = new Map<Iteration, IterationDetails>();
      data.iterations.forEach((item: IterationDetails, index: number) => {
        runResultMap.set(index + 1, item);
      });
      runResults.push({ ...data, iterations: runResultMap });
    });

    return { success: true, data: runResults };
  } catch (e) {
    Sentry.captureException(e, {
      extra: { collectionId },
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
