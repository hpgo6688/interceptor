import { getFirestore, doc, getDoc } from "services/backend/firestore";

import { COLLECTION_NAME } from "./constants";
import { getFile } from "services/storageService";
import { SessionRecordingMetadata } from "views/features/sessions/SessionViewer/types";
import { getOwnerId } from "backend/utils";

const isOwner = (recording: SessionRecordingMetadata, uid: string) => {
  if (uid === recording.ownerId) return true;

  return false;
};

const fetchRecordingEvents = async (filePath: string | undefined) => {
  if (filePath) {
    return await getFile(filePath);
  }
  return null;
};

export const getRecording = async (
  sessionId: string,
  uid: string,
  workspaceId: string | null,
  email: string
): Promise<any> => {
  if (workspaceId === undefined) {
    throw new Error("Workspace ID is undefined");
  }

  const db = getFirestore();
  const sessionRecordingRef = doc(db, COLLECTION_NAME, sessionId);
  const snapshot = await getDoc(sessionRecordingRef);

  const ownerId = getOwnerId(uid, workspaceId);

  if (!snapshot.exists()) {
    const err = new Error("The session recording you were looking for does not exist.");
    err.name = "NotFound";
    throw err;
  }

  const data = snapshot.data() as SessionRecordingMetadata;

  const response: any = {
    payload: {
      ...data,
      isRequestedByOwner: isOwner(data, ownerId),
    },
    events: null,
  };

  response.events = await fetchRecordingEvents(data?.eventsFilePath);
  return response;
};
