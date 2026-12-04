import { collection, getDocs, getFirestore, query, where } from "services/backend/firestore";
import { RuleTemplate } from "features/rules";

export const getTemplates = async (templateIds: string[]): Promise<RuleTemplate[] | null> => {
  const templates = await getTemplatesFromBackend(templateIds);
  return templates;
};

const getTemplatesFromBackend = async (templateIds: string[]): Promise<RuleTemplate[] | null> => {
  const db = getFirestore();
  const templateQuery = query(collection(db, "templates"), where("id", "in", templateIds));
  const querySnapshot = await getDocs(templateQuery);

  if (!querySnapshot.empty) {
    const templates: RuleTemplate[] = [];

    querySnapshot.forEach((doc) => {
      templates.push({ ...doc.data(), id: doc.id } as RuleTemplate);
    });

    return templates;
  } else {
    return null;
  }
};
