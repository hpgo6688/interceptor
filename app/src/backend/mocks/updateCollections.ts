import { doc, getFirestore, Timestamp, writeBatch } from "services/backend/firestore";
import { RQMockCollection } from "components/features/mocksV2/types";

export const updateCollections = async (
  uid: string,
  collections: Partial<RQMockCollection>[]
): Promise<boolean | null> => {
  if (!uid) {
    return null;
  }

  const result = await updateCollectionsInBackend(uid, collections);

  return result;
};

const updateCollectionsInBackend = async (uid: string, collections: Partial<RQMockCollection>[]): Promise<boolean> => {
  try {
    const db = getFirestore();
    const collectionsBatch = writeBatch(db);

    collections.forEach((collection) => {
      if (collection.id) {
        const collectionRef = doc(db, "mocks", collection.id);

        collectionsBatch.set(
          collectionRef,
          { ...collection, lastUpdatedBy: uid, updatedTs: Timestamp.now().toMillis() },
          { merge: true }
        );
      }
    });

    await collectionsBatch.commit();

    return true;
  } catch (error) {
    return false;
  }
};
