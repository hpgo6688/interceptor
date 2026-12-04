import { collection, getDocs, getFirestore, query, where } from "services/backend/firestore";
import { MockType, RQMockMetadataSchema } from "components/features/mocksV2/types";
import { getOwnerId } from "backend/utils";
import * as Sentry from "@sentry/react";

export const getMocks = async (uid: string, type: MockType, teamId?: string): Promise<RQMockMetadataSchema[]> => {
  if (!uid) {
    return [];
  }

  const ownerId = getOwnerId(uid, teamId);

  try {
    return await getMocksFromBackend(ownerId, type);
  } catch {
    return [];
  }
};

const getMocksFromBackend = async (ownerId: string, type?: MockType): Promise<RQMockMetadataSchema[]> => {
  const db = getFirestore();
  const rootMocksRef = collection(db, "mocks");

  let q = query(rootMocksRef, where("ownerId", "==", ownerId), where("deleted", "in", [false]));

  if (type) {
    q = query(q, where("type", "==", type));
  }

  const result: any = [];
  const snapshot = await getDocs(q);

  if (snapshot.empty) {
    return [];
  }

  const erroredMockIds: string[] = [];
  snapshot.forEach((doc: any) => {
    const data = doc.data();
    if (!data?.id) {
      erroredMockIds.push(doc.id);
    }
    result.push({ ...data, id: doc.id });
  });

  if (erroredMockIds.length > 0) {
    Sentry.captureException(new Error(`Incomplete Mocks Found`), {
      extra: {
        mockIds: erroredMockIds,
      },
    });
  }

  return result;
};
