import { RQNetworkEvent } from "../../types";

export interface NetworkGroupHeader {
  _isGroupHeader: true;
  host: string;
  count: number;
  collapsed: boolean;
}

export type NetworkListItem = RQNetworkEvent | NetworkGroupHeader;

export const isNetworkGroupHeader = (item: NetworkListItem): item is NetworkGroupHeader => {
  return !!(item as NetworkGroupHeader)?._isGroupHeader;
};

export const getNetworkEventHost = (event: RQNetworkEvent): string => {
  try {
    return new URL(event.request.url).host || "(unknown)";
  } catch (e) {
    return "(invalid)";
  }
};

/** First-seen host order, requests kept in capture order within each host. */
export const buildDomainGroupedResources = (
  events: RQNetworkEvent[],
  collapsedHosts: ReadonlySet<string>
): NetworkListItem[] => {
  const hostOrder: string[] = [];
  const byHost = new Map<string, RQNetworkEvent[]>();

  for (const event of events) {
    const host = getNetworkEventHost(event);
    let bucket = byHost.get(host);
    if (!bucket) {
      bucket = [];
      byHost.set(host, bucket);
      hostOrder.push(host);
    }
    bucket.push(event);
  }

  const items: NetworkListItem[] = [];
  for (const host of hostOrder) {
    const hostEvents = byHost.get(host) || [];
    const collapsed = collapsedHosts.has(host);
    items.push({
      _isGroupHeader: true,
      host,
      count: hostEvents.length,
      collapsed,
    });
    if (!collapsed) {
      items.push(...hostEvents);
    }
  }
  return items;
};
