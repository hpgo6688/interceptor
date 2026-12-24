import { EXTENSION_MESSAGES } from "../constants";
import { getGroups, getRule } from "../rulesStore";
import { saveRecord } from "../storage";
import { Group, ObjectType, Rule, RuleType, SourceKey, SourceOperator, Status } from "../types";
import { generateUUID, updateLastUpdatedTS } from "../utils";
import { generateReadableResponseRuleTitle, getBaseUrl, getHostFromUrl } from "./utils";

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
  requestMethod?: string;
  statusCode?: number | string;
  graphQLOperationName?: string;
  /** When true, put the rule under a Rule Group named after the chosen domain. */
  groupByDomain?: boolean;
  /** Explicit group name (API host or site host). Used when groupByDomain is true. */
  groupDomainName?: string;
  /** When true, use path/operation as rule.name; rule id stays unchanged. */
  readableRuleTitle?: boolean;
}

const notifyRecordUpdated = (record: Rule | Group) => {
  chrome.runtime.sendMessage({
    action: EXTENSION_MESSAGES.NOTIFY_RECORD_UPDATED_IN_POPUP,
    payload: record,
  });
};

const persistRule = async (rule: Rule): Promise<Rule> => {
  await saveRecord(rule.id, rule);
  await updateLastUpdatedTS();
  notifyRecordUpdated(rule);
  return rule;
};

/** Find or create an Active rule group with the given domain name. */
export const getOrCreateDomainGroup = async (domainName: string): Promise<Group> => {
  const domain = domainName.trim();
  if (!domain) {
    throw new Error("Domain name is required for grouping");
  }

  const groups = await getGroups();
  const existing = groups.find((group) => group.name === domain);
  if (existing?.id) {
    return existing;
  }

  const now = Date.now();
  const group = {
    id: `Group_${generateUUID().replace(/-/g, "").slice(0, 8)}`,
    name: domain,
    description: "",
    objectType: ObjectType.GROUP,
    status: Status.ACTIVE,
    creationDate: now,
    modificationDate: now,
    children: [],
  } as Group;

  await saveRecord(group.id, group);
  await updateLastUpdatedTS();
  notifyRecordUpdated(group);
  return group;
};

const resolveGroupId = async (input: SaveRequestlyResponseInput): Promise<string> => {
  if (!input.groupByDomain) {
    return "";
  }
  const domainName = input.groupDomainName || getHostFromUrl(input.requestUrl);
  const group = await getOrCreateDomainGroup(domainName);
  return group.id;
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
  const groupId = await resolveGroupId(input);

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

  let defaultRuleName = (input.requestUrl || "").trim();
  try {
    defaultRuleName = getBaseUrl(input.requestUrl) || defaultRuleName;
  } catch {
    // Keep the raw request URL when it cannot be parsed.
  }

  const ruleName = input.readableRuleTitle
    ? generateReadableResponseRuleTitle(input.requestUrl, {
        graphQLOperationName: input.graphQLOperationName,
        method: input.requestMethod,
      })
    : defaultRuleName;

  const now = Date.now();
  const rule: Rule = {
    id: ruleId,
    name: ruleName,
    description: `Modify Response Body of ${baseUrl}`,
    objectType: ObjectType.RULE,
    ruleType: RuleType.RESPONSE,
    status: Status.ACTIVE,
    groupId,
    creationDate: now,
    modificationDate: now,
    pairs: [pair as unknown as Rule["pairs"][number]],
  };

  return persistRule(rule);
};

const updateResponseRule = async (
  ruleId: string,
  responseBody: string,
  input: SaveRequestlyResponseInput
): Promise<Rule> => {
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

  let groupId = rule.groupId || "";
  if (input.groupByDomain) {
    groupId = await resolveGroupId(input);
  }

  const nextName = input.readableRuleTitle
    ? generateReadableResponseRuleTitle(input.requestUrl, {
        graphQLOperationName: input.graphQLOperationName,
        method: input.requestMethod,
      })
    : rule.name;

  return persistRule({
    ...rule,
    name: nextName,
    pairs,
    groupId,
    modificationDate: Date.now(),
  });
};

/**
 * Persist an edited response body onto a Response rule.
 * Updates the matched rule when ruleId is present; otherwise creates an Active Response rule.
 * With groupByDomain, rules are placed under a Rule Group named after the request host.
 */
export const saveRequestlyResponseRule = async (input: SaveRequestlyResponseInput): Promise<Rule> => {
  if (input.ruleId) {
    try {
      return await updateResponseRule(input.ruleId, input.responseBody, input);
    } catch (e) {
      // Fall through and create if the previous match disappeared from storage.
    }
  }

  return createResponseRule(input);
};
