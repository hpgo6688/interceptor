/** LocalStorage key under `rq-devtools` for auto-assigning Response rules to domain-named groups. */
export const GROUP_BY_DOMAIN_STORAGE_KEY = "networkGroupByDomain";

/** LocalStorage key under `rq-devtools`: `api` = request host, `site` = inspected page host. */
export const GROUP_DOMAIN_SOURCE_STORAGE_KEY = "networkGroupDomainSource";

export type GroupDomainSource = "api" | "site";

/** LocalStorage key under `rq-devtools` for using path/operation as rule.name (id unchanged). */
export const READABLE_RULE_TITLE_STORAGE_KEY = "networkReadableRuleTitle";

/** LocalStorage key under `rq-devtools` for Network resource type filter (All / Fetch/XHR / …). */
export const RESOURCE_TYPE_FILTER_STORAGE_KEY = "networkResourceTypeFilter";
