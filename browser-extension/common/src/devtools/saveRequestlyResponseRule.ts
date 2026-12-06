import { EXTENSION_MESSAGES } from "../constants";
import { getRule } from "../rulesStore";
import { saveRecord } from "../storage";
import { ObjectType, Rule, RuleType, SourceKey, SourceOperator, Status } from "../types";
import { generateUUID, updateLastUpdatedTS } from "../utils";
import { generateRuleName, getBaseUrl } from "./utils";

type ResponsePair = {
  id?: string;
  source?: Record<string, unknown>;
  response?: {
    type?: string;
    value?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

export interface SaveRequestlyResponseInput {
  ruleId?: string;
  responseBody: string;
  requestUrl: string;
  statusCode?: number | string;
  graphQLOperationName?: string;
}

const persistRule = async (rule: Rule): Promise<Rule> => {
  await saveRecord(rule.id, rule);
  await updateLastUpdatedTS();
  chrome.runtime.sendMessage({
    action: EXTENSION_MESSAGES.NOTIFY_RECORD_UPDATED_IN_POPUP,
    payload: rule,
  });
  return rule;
};

const createResponseRule = async (input: SaveRequestlyResponseInput): Promise<Rule> => {
  const baseUrl = getBaseUrl(input.requestUrl);
  const pairId = generateUUID();
  const ruleId = `Response_${generateUUID().replace(/-/g, "").slice(0, 8)}`;
  const isGraphQL = !!input.graphQLOperationName;
  const statusCode =
    input.statusCode === undefined || input.statusCode === null || input.statusCode === 0
      ? ""
      : String(input.statusCode);

  const pair: ResponsePair = {
    id: pairId,
    source: {
      key: SourceKey.URL,
      operator: SourceOperator.CONTAINS,
      value: baseUrl,
      filters: isGraphQL
        ? [
            {
              requestPayload: {
                key: "operationName",
                value: input.graphQLOperationName,
              },
            },
          ]
        : [],
    },
    response: {
      type: "static",
      value: input.responseBody,
      resourceType: isGraphQL ? "graphqlApi" : "restApi",
      statusCode,
    },
  };

  const now = Date.now();
  const rule: Rule = {
    id: ruleId,
    name: generateRuleName("Modify Response Body"),
    description: `Modify Response Body of ${baseUrl}`,
    objectType: ObjectType.RULE,
    ruleType: RuleType.RESPONSE,
    status: Status.ACTIVE,
    groupId: "",
    creationDate: now,
    modificationDate: now,
    pairs: [pair as unknown as Rule["pairs"][number]],
  };

  return persistRule(rule);
};

const updateResponseRule = async (ruleId: string, responseBody: string): Promise<Rule> => {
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

  return persistRule({
    ...rule,
    pairs,
    modificationDate: Date.now(),
  });
};

/**
 * Persist an edited response body onto a Response rule.
 * Updates the matched rule when ruleId is present; otherwise creates an Active Response rule.
 */
export const saveRequestlyResponseRule = async (input: SaveRequestlyResponseInput): Promise<Rule> => {
  if (input.ruleId) {
    try {
      return await updateResponseRule(input.ruleId, input.responseBody);
    } catch (e) {
      // Fall through and create if the previous match disappeared from storage.
    }
  }

  return createResponseRule(input);
};
