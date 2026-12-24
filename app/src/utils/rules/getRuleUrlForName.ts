type RuleLike = {
  name?: string;
  pairs?: Array<{
    source?: {
      value?: string;
      filters?: Array<{
        pageUrl?: {
          value?: string;
        };
      }>;
    };
  }>;
};

const trimToName = (value?: string): string => (typeof value === "string" ? value.trim() : "");

/** Resolve a rule URL/source value that can be used as the rule name. */
export const getRuleUrlForName = (rule?: RuleLike | null): string => {
  const pairs = Array.isArray(rule?.pairs) ? rule.pairs : [];

  for (const pair of pairs) {
    const sourceValue = trimToName(pair?.source?.value);
    if (sourceValue) {
      return sourceValue;
    }

    const filters = Array.isArray(pair?.source?.filters) ? pair.source.filters : [];
    for (const filter of filters) {
      const pageUrlValue = trimToName(filter?.pageUrl?.value);
      if (pageUrlValue) {
        return pageUrlValue;
      }
    }
  }

  return "";
};

/** If the rule name is empty, fall back to the rule URL/source value. */
export const applyUrlAsRuleNameIfEmpty = <T extends RuleLike>(rule: T): T => {
  if (trimToName(rule?.name)) {
    return rule;
  }

  const urlName = getRuleUrlForName(rule);
  if (!urlName) {
    return rule;
  }

  return {
    ...rule,
    name: urlName,
  };
};
