import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NetworkEvent, ResourceFilters, NetworkSettings, RQNetworkEvent } from "../../types";
import { PrimaryToolbar, FiltersToolbar } from "./toolbars";
import EmptyContainerPlaceholder from "../../components/EmptyContainerPlaceholder/EmptyContainerPlaceholder";
import { ResourceTypeFilterValue } from "../../components/ResourceTypeFilter";
import { ResourceTable } from "@requestly-ui/resource-table";
import { NETWORK_TABLE_COLUMN_IDS, useNetworkEventTableColumns } from "./columns";
import networkEventDetailsTabs from "./details-tabs";
import { enrichNetworkEvent, getCurrentColorScheme, matchResourceTypeFilter } from "../../utils";
import useLocalStorageState from "../../hooks/useLocalStorageState";
import {
  buildDomainGroupedResources,
  isNetworkGroupHeader,
  NetworkListItem,
} from "./networkListUtils";
import "./networkContainer.scss";
import { getGraphQLDetails } from "./networkLogUtils";

const GROUP_BY_DOMAIN_STORAGE_KEY = "networkGroupByDomain";

const NetworkContainer: React.FC = () => {
  const [networkEvents, setNetworkEvents] = useState<RQNetworkEvent[]>([]);
  const [collapsedHosts, setCollapsedHosts] = useState<Set<string>>(() => new Set());
  const [filters, setFilters] = useState<ResourceFilters>({
    url: "",
    resourceType: ResourceTypeFilterValue.ALL,
  });
  const [groupByDomainStored, setGroupByDomainStored] = useLocalStorageState(
    GROUP_BY_DOMAIN_STORAGE_KEY,
    "false"
  );
  const groupByDomain = groupByDomainStored === "true";
  const [settings, setSettings] = useState<NetworkSettings>({
    preserveLog: false,
    groupByDomain,
  });
  const preserveLogRef = useRef(false);
  const columns = useNetworkEventTableColumns(groupByDomain);

  const clearEvents = useCallback(() => {
    setNetworkEvents([]);
    setCollapsedHosts(new Set());
  }, []);

  useEffect(() => {
    chrome.devtools.network.onRequestFinished.addListener((networkEvent: NetworkEvent) => {
      enrichNetworkEvent(networkEvent);
      const rqNetworkEvent: RQNetworkEvent = {
        ...networkEvent,
        getContent: networkEvent.getContent,
        metadata: {
          graphQLDetails: getGraphQLDetails(networkEvent),
        },
      };

      setNetworkEvents((prev) => [...prev, rqNetworkEvent]);
    });

    chrome.devtools.network.onNavigated.addListener(() => {
      if (!preserveLogRef.current) {
        clearEvents();
      }
    });
  }, [clearEvents]);

  useEffect(() => {
    preserveLogRef.current = settings.preserveLog;
  }, [settings.preserveLog]);

  useEffect(() => {
    setSettings((prev) => ({ ...prev, groupByDomain }));
  }, [groupByDomain]);

  const onSettingsChange = useCallback(
    (nextSettings: NetworkSettings) => {
      setSettings(nextSettings);
      setGroupByDomainStored(nextSettings.groupByDomain ? "true" : "false");
    },
    [setGroupByDomainStored]
  );

  const filterNetworkEvents = useCallback(
    (networkEvent: RQNetworkEvent): boolean => {
      // TODO: filters.url filters by url and postData text. Not modifying the variable name for now.
      if (filters.url) {
        const url = networkEvent.request.url.toLowerCase();
        const postDataText = networkEvent.request.postData?.text?.toLowerCase();
        if (!(url.includes(filters.url.toLowerCase()) || postDataText?.includes(filters.url.toLowerCase()))) {
          return false;
        }
      }

      if (filters.resourceType && !matchResourceTypeFilter(networkEvent._resourceType, filters.resourceType)) {
        return false;
      }

      return true;
    },
    [filters]
  );

  const filteredEvents = useMemo(
    () => networkEvents.filter(filterNetworkEvents),
    [networkEvents, filterNetworkEvents]
  );

  const tableResources = useMemo<NetworkListItem[]>(
    () => (groupByDomain ? buildDomainGroupedResources(filteredEvents, collapsedHosts) : filteredEvents),
    [groupByDomain, filteredEvents, collapsedHosts]
  );

  const checkEventFailed = useCallback((item: NetworkListItem) => {
    if (isNetworkGroupHeader(item)) {
      return false;
    }
    const status = item.response.status;
    return !status || (status >= 400 && status <= 599);
  }, []);

  const onRowSelection = useCallback(
    (item: NetworkListItem) => {
      if (!groupByDomain || !isNetworkGroupHeader(item)) {
        return;
      }
      setCollapsedHosts((prev) => {
        const next = new Set(prev);
        if (next.has(item.host)) {
          next.delete(item.host);
        } else {
          next.add(item.host);
        }
        return next;
      });
    },
    [groupByDomain]
  );

  const rowStyle = useCallback((item: NetworkListItem) => {
    if (isNetworkGroupHeader(item)) {
      return { fontWeight: 600 };
    }
    return {};
  }, []);

  return (
    <div className="network-container">
      <PrimaryToolbar clearEvents={clearEvents} settings={settings} onSettingsChange={onSettingsChange} />
      {networkEvents.length > 0 ? (
        <>
          <FiltersToolbar filters={filters} onFiltersChange={setFilters} />
          <div className="network-table-container">
            <ResourceTable
              colorScheme={getCurrentColorScheme()}
              resources={tableResources}
              columns={columns}
              primaryColumnKeys={[NETWORK_TABLE_COLUMN_IDS.URL]}
              detailsTabs={networkEventDetailsTabs}
              isFailed={checkEventFailed}
              onRowSelection={onRowSelection}
              rowStyle={rowStyle}
            />
          </div>
        </>
      ) : (
        <EmptyContainerPlaceholder
          lines={["Recording network activity...", "Perform a request or Reload the page to see network requests."]}
        />
      )}
    </div>
  );
};

export default NetworkContainer;
