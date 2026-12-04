import { doc, getFirestore, Timestamp, writeBatch } from "services/backend/firestore";
import { getOwnerId } from "backend/utils";
import Logger from "lib/logger";
import { captureException } from "./utils";

export const deleteApiRecords = async (
  uid: string,
  recordIds: string[],
  teamId?: string
): Promise<{ success: boolean; data: unknown }> => {
  if (!uid) {
    return { success: false, data: null };
  }

  const ownerId = getOwnerId(uid, teamId);
  const result = await deleteApiRecordsFromBackend(uid, ownerId, recordIds);
  return result;
};

const deleteApiRecordsFromBackend = async (
  uid: string,
  ownerId: string,
  recordIds: string[]
): Promise<{ success: boolean; data: unknown }> => {
  try {
    const db = getFirestore();
    const batch = writeBatch(db);

    recordIds.forEach((record) => {
      const recordRef = doc(db, "apis", record);

      batch.set(
        recordRef,
        {
          deleted: true,
          updatedBy: uid,
          updatedTs: Timestamp.now().toMillis(),
        },
        { merge: true }
      );
    });

    await batch.commit();

    return { success: true, data: null };
  } catch (error) {
    captureException(error);
    Logger.error("Error while deleting api records!", error);
    return { success: false, data: null };
  }
};
