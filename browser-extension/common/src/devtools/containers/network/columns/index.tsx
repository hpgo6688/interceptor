import React, { useMemo } from "react";
import { CaretDownOutlined, CaretRightOutlined } from "@ant-design/icons";
import { Column } from "@requestly-ui/resource-table";
import { isNetworkGroupHeader, NetworkListItem } from "../networkListUtils";
import "./columns.scss";

export enum NETWORK_TABLE_COLUMN_IDS {
  URL = "url",
  METHOD = "method",
  STATUS = "status",
  TYPE = "type",
  SIZE = "size",
  TIME = "time",
}

const formatUrlPath = (url: string): string => {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  } catch (e) {
    return url;
  }
};

export const getNetworkEventTableColumns = (groupByDomain: boolean): Column<NetworkListItem>[] => [
  {
    key: NETWORK_TABLE_COLUMN_IDS.URL,
    header: "URL",
    render: (item) => {
      if (isNetworkGroupHeader(item)) {
        return (
          <div className={`network-group-header-cell ${item.collapsed ? "is-collapsed" : ""}`}>
            {item.collapsed ? (
              <CaretRightOutlined className="network-group-header-caret" />
            ) : (
              <CaretDownOutlined className="network-group-header-caret" />
            )}
            <span className="network-group-header-host">{item.host}</span>
            <span className="network-group-header-count">{item.count}</span>
          </div>
        );
      }

      const url = item.request.url;
      const displayUrl = groupByDomain ? formatUrlPath(url) : url;
      if (item?.metadata?.graphQLDetails) {
        const { operationName } = item.metadata.graphQLDetails;
        return (
          <div className="table-cell-url-wrapper">
            <span className="table-cell-url" title={url}>
              {displayUrl}
            </span>
            <span className="table-cell-url-graphql-operation-name">{`(${operationName})`}</span>
          </div>
        );
      }
      return (
        <span className="table-cell-url" title={url}>
          {displayUrl}
        </span>
      );
    },
  },
  {
    key: NETWORK_TABLE_COLUMN_IDS.METHOD,
    header: "Method",
    width: 6,
    render: (item) => (isNetworkGroupHeader(item) ? "" : item.request.method),
  },
  {
    key: NETWORK_TABLE_COLUMN_IDS.STATUS,
    header: "Status",
    width: 6,
    render: (item) => (isNetworkGroupHeader(item) ? "" : item.response.status || "(canceled)"),
  },
  {
    key: NETWORK_TABLE_COLUMN_IDS.TYPE,
    header: "Type",
    width: 10,
    render: (item) => (isNetworkGroupHeader(item) ? "" : item._resourceType),
  },
  {
    key: NETWORK_TABLE_COLUMN_IDS.SIZE,
    header: "Size",
    width: 8,
    render: (item) => {
      if (isNetworkGroupHeader(item)) {
        return "";
      }
      const bytes = item.response.content.size;

      if (bytes < 1000) {
        return `${bytes} B`;
      }

      if (bytes < 1000000) {
        return `${Math.round(bytes / 1000)} Kb`;
      }

      return `${(bytes / 1000000).toFixed(1)} Mb`;
    },
  },
  {
    key: NETWORK_TABLE_COLUMN_IDS.TIME,
    header: "Time",
    width: 8,
    render: (item) => {
      if (isNetworkGroupHeader(item)) {
        return "";
      }
      const ms = Math.ceil(item.time);

      if (ms < 1000) {
        return `${ms} ms`;
      }

      return `${(ms / 1000).toFixed(3)} s`;
    },
  },
];

/** @deprecated Prefer getNetworkEventTableColumns(groupByDomain). */
const networkEventTableColumns = getNetworkEventTableColumns(false);

export default networkEventTableColumns;

export const useNetworkEventTableColumns = (groupByDomain: boolean): Column<NetworkListItem>[] => {
  return useMemo(() => getNetworkEventTableColumns(groupByDomain), [groupByDomain]);
};
