import { EXTENSION_MESSAGES } from "../constants";
import { getRule } from "../rulesStore";
import { saveRecord } from "../storage";
import { Rule } from "../types";
import { updateLastUpdatedTS } from "../utils";

type ResponsePair = {
  response?: {
    type?: string;
    value?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

/**
 * Persist an edited response body onto the matched Response rule.
 * Writes to extension storage (source of truth for interception) and notifies the web app
 * so it can refresh / sync when cloud sync is enabled.
 */
export const saveRequestlyResponseRule = async (ruleId: string, responseBody: string): Promise<Rule> => {
  const rule = await getRule(ruleId);
  if (!rule?.id) {
    throw new Error("Rule not found");
  }

  if (!rule.pairs?.length) {
    throw new Error("Rule has no pairs");
  }

  const pairs = rule.pairs.map((pair, index) => {
    if (index !== 0) {
      return pair;
    }
    const responsePair = pair as unknown as ResponsePair;
    return {
      ...responsePair,
      response: {
        ...(responsePair.response || {}),
        type: "static",
        value: responseBody,
      },
    } as unknown as typeof pair;
  });

  const updatedRule: Rule = {
    ...rule,
    pairs,
    modificationDate: Date.now(),
  };

  await saveRecord(updatedRule.id, updatedRule);
  await updateLastUpdatedTS();

  chrome.runtime.sendMessage({
    action: EXTENSION_MESSAGES.NOTIFY_RECORD_UPDATED_IN_POPUP,
    payload: updatedRule,
  });

  return updatedRule;
};
