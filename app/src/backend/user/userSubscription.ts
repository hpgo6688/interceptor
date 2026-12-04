import { UserSubscription } from "backend/models/userSubscriptions";
import { doc, getDoc, getFirestore } from "services/backend/firestore";

export const getUserSubscription = async (uid: string): Promise<UserSubscription | null> => {
  const db = getFirestore();
  const userSubscriptionDocRef = doc(db, "individualSubscriptions", uid);

  const snapshot = await getDoc(userSubscriptionDocRef);

  if (snapshot.exists()) {
    const data = snapshot.data() as UserSubscription;
    return data;
  } else {
    return null;
  }
};
