import { doc, getDoc, getFirestore } from "services/backend/firestore";
import { User } from "../models/users";

export const getUser = async (userId: string): Promise<User | undefined> => {
  if (!userId) {
    return undefined;
  }

  const user = await getUserFromBackend(userId);

  return user;
};

const getUserFromBackend = async (userId: string): Promise<User | undefined> => {
  const db = getFirestore();
  const docRef = doc(db, "users", userId);

  const snapshot = await getDoc(docRef);

  if (snapshot.exists()) {
    const data = snapshot.data() as User;
    return data;
  } else {
    return undefined;
  }
};
