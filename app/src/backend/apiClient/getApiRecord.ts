import { doc, getDoc, getFirestore } from "services/backend/firestore";
import { RQAPI } from "features/apiClient/types";
import { enforceLatestRecordSchema } from "./parser";

type GetApiRecordResult = (
  | {
      success: true;
      data: RQAPI.ApiClientRecord;
    }
  | {
      success: false;
      data: null;
    }
) & {
  message?: string;
};

export const getApiRecord = async (recordId: string): Promise<GetApiRecordResult> => {
  const result = await getApiRecordFromBackend(recordId);
  return result;
};

const getApiRecordFromBackend = async (recordId: string): Promise<GetApiRecordResult> => {
  const db = getFirestore();
  const docRef = doc(db, "apis", recordId);

  const snapshot = await getDoc(docRef);

  if (snapshot.exists()) {
    const data = snapshot.data();
    const id = snapshot.id;
    const processedData = enforceLatestRecordSchema(id, data);

    return { success: true, data: processedData };
  }

  return { success: false, data: null, message: "Not found!" };
};
