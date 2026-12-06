import React, { useCallback, useEffect, useRef, useState } from "react";
import { GroupDomainSource, NetworkEvent, ResourceFilters, NetworkSettings, RQNetworkEvent } from "../../types";
import { PrimaryToolbar, FiltersToolbar } from "./toolbars";
import EmptyContainerPlaceholder from "../../components/EmptyContainerPlaceholder/EmptyContainerPlaceholder";
import { ResourceTypeFilterValue } from "../../components/ResourceTypeFilter";
import { ResourceTable } from "@requestly-ui/resource-table";
import networkEventTableColumns, { NETWORK_TABLE_COLUMN_IDS } from "./columns";
import networkEventDetailsTabs from "./details-tabs";
import { enrichNetworkEvent, getCurrentColorScheme, matchResourceTypeFilter } from "../../utils";
import useLocalStorageState from "../../hooks/useLocalStorageState";
import {
  GROUP_BY_DOMAIN_STORAGE_KEY,
  GROUP_DOMAIN_SOURCE_STORAGE_KEY,
  READABLE_RULE_TITLE_STORAGE_KEY,
  RESOURCE_TYPE_FILTER_STORAGE_KEY,
} from "../../networkSettingsKeys";
import "./networkContainer.scss";
import { getGraphQLDetails } from "./networkLogUtils";

const isResourceTypeFilterValue = (value: string): value is ResourceTypeFilterValue =>
  Object.values(ResourceTypeFilterValue).includes(value as ResourceTypeFilterValue);

const NetworkContainer: React.FC = () => {
  const [networkEvents, setNetworkEvents] = useState<RQNetworkEvent[]>([]);
  const [resourceTypeFilterStored, setResourceTypeFilterStored] = useLocalStorageState(
    RESOURCE_TYPE_FILTER_STORAGE_KEY,
    ResourceTypeFilterValue.ALL
  );
  const resourceTypeFilter = isResourceTypeFilterValue(String(resourceTypeFilterStored))
    ? (resourceTypeFilterStored as ResourceTypeFilterValue)
    : ResourceTypeFilterValue.ALL;
  const [filters, setFilters] = useState<ResourceFilters>({
    url: "",
    resourceType: resourceTypeFilter,
  });
  const [groupByDomainStored, setGroupByDomainStored] = useLocalStorageState(
    GROUP_BY_DOMAIN_STORAGE_KEY,
    "false"
  );
  const [groupDomainSourceStored, setGroupDomainSourceStored] = useLocalStorageState(
    GROUP_DOMAIN_SOURCE_STORAGE_KEY,
    "api"
  );
  const [readableRuleTitleStored, setReadableRuleTitleStored] = useLocalStorageState(
    READABLE_RULE_TITLE_STORAGE_KEY,
    "false"
  );
  const groupByDomain = groupByDomainStored === "true";
  const groupDomainSource: GroupDomainSource = groupDomainSourceStored === "site" ? "site" : "api";
  const readableRuleTitle = readableRuleTitleStored === "true";
  const [settings, setSettings] = useState<NetworkSettings>({
    preserveLog: false,
    groupByDomain,
    groupDomainSource,
    readableRuleTitle,
  });
  const preserveLogRef = useRef(false);

  const clearEvents = useCallback(() => {
    setNetworkEvents([]);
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
    setSettings((prev) => ({ ...prev, groupByDomain, groupDomainSource, readableRuleTitle }));
  }, [groupByDomain, groupDomainSource, readableRuleTitle]);

  const onSettingsChange = useCallback(
    (nextSettings: NetworkSettings) => {
      setSettings(nextSettings);
      setGroupByDomainStored(nextSettings.groupByDomain ? "true" : "false");
      setGroupDomainSourceStored(nextSettings.groupDomainSource === "site" ? "site" : "api");
      setReadableRuleTitleStored(nextSettings.readableRuleTitle ? "true" : "false");
    },
    [setGroupByDomainStored, setGroupDomainSourceStored, setReadableRuleTitleStored]
  );

  const onFiltersChange = useCallback(
    (nextFilters: ResourceFilters) => {
      setFilters(nextFilters);
      const nextResourceType = nextFilters.resourceType || ResourceTypeFilterValue.ALL;
      setResourceTypeFilterStored(nextResourceType);
    },
    [setResourceTypeFilterStored]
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

  const checkEventFailed = useCallback((networkEvent: RQNetworkEvent) => {
    const status = networkEvent.response.status;
    return !status || (status >= 400 && status <= 599);
  }, []);

  return (
    <div className="network-container">
      <PrimaryToolbar clearEvents={clearEvents} settings={settings} onSettingsChange={onSettingsChange} />
      {networkEvents.length > 0 ? (
        <>
          <FiltersToolbar filters={filters} onFiltersChange={onFiltersChange} />
          <ResourceTable
            colorScheme={getCurrentColorScheme()}
            resources={networkEvents}
            columns={networkEventTableColumns}
            primaryColumnKeys={[NETWORK_TABLE_COLUMN_IDS.URL]}
            detailsTabs={networkEventDetailsTabs}
            filter={filterNetworkEvents}
            isFailed={checkEventFailed}
          />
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
