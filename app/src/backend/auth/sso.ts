import { doc, getDoc, getFirestore } from "services/backend/firestore";

export const getSSOProviderId = async (email: string) => {
  try {
    const domain = email.split("@")[1];
    if (!domain) return null;

    const db = getFirestore();
    const docRef = doc(db, "sso", domain);

    const snapshot = await getDoc(docRef);

    if (snapshot.exists()) {
      const data = snapshot.data();
      return data?.providerId;
    } else {
      return null;
    }
  } catch (err) {
    console.log(err);
  }
};
