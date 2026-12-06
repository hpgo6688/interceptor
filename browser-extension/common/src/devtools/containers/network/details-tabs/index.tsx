import React from "react";
import { DetailsTab } from "@requestly-ui/resource-table";
import { RQNetworkEvent } from "../../../types";
import GeneralTabContent from "./GeneralTabContent/GeneralTabContent";
import HeadersTabContent from "./HeadersTabContent/HeadersTabContent";
import PayloadTabContent from "./PayloadTabContent/PayloadTabContent";
// @ts-ignore
import { ObjectInspector } from "@devtools-ds/object-inspector";
import ResponseTabContent from "./ResponseTabContent/ResponseTabContent";
import { isNetworkGroupHeader, NetworkListItem } from "../networkListUtils";

const renderNetworkDetails = (
  item: NetworkListItem,
  renderEvent: (networkEvent: RQNetworkEvent) => React.ReactNode
) => {
  if (isNetworkGroupHeader(item)) {
    return (
      <div className="network-group-details">
        {item.count} request{item.count === 1 ? "" : "s"} to <strong>{item.host}</strong>
      </div>
    );
  }
  return renderEvent(item);
};

const networkEventDetailsTabs: DetailsTab<NetworkListItem>[] = [
  {
    key: "general",
    label: "General",
    render: (item) => renderNetworkDetails(item, (networkEvent) => <GeneralTabContent networkEvent={networkEvent} />),
  },
  {
    key: "headers",
    label: "Headers",
    render: (item) => renderNetworkDetails(item, (networkEvent) => <HeadersTabContent networkEvent={networkEvent} />),
  },
  {
    key: "payload",
    label: "Payload",
    render: (item) => renderNetworkDetails(item, (networkEvent) => <PayloadTabContent networkEvent={networkEvent} />),
  },
  {
    key: "response",
    label: "Response",
    render: (item) => renderNetworkDetails(item, (networkEvent) => <ResponseTabContent networkEvent={networkEvent} />),
  },
  {
    key: "har",
    label: "HAR",
    render: (item) =>
      renderNetworkDetails(item, (networkEvent) => (
        <ObjectInspector expandLevel={3} data={networkEvent} includePrototypes={false} className="object-inspector" />
      )),
  },
];

export default networkEventDetailsTabs;
