import { getFunctions, httpsCallable } from "services/backend/functions";

export const requestBillingTeamAccess = async (billingId: string) => {
  const sendRequest = httpsCallable<{ billingId: string }, null>(
    getFunctions(),
    "premiumNotifications-requestEnterprisePlanFromAdmin"
  );
  return sendRequest({ billingId });
};
