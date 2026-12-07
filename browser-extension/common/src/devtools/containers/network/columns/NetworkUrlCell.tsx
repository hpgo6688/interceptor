import React, { useEffect, useState } from "react";
import { ResourceTypeFilterValue } from "../../../components/ResourceTypeFilter";
import { findRequestlyResponse, subscribeExecutionEvents } from "../../../executionLog";
import { RQNetworkEvent } from "../../../types";
import { matchResourceTypeFilter } from "../../../utils";

interface Props {
  networkEvent: RQNetworkEvent;
}

const NetworkUrlCell: React.FC<Props> = ({ networkEvent }) => {
  const url = networkEvent.request.url;
  const isAjax = matchResourceTypeFilter(networkEvent._resourceType, ResourceTypeFilterValue.AJAX);
  const [matchedRule, setMatchedRule] = useState(() =>
    isAjax ? Boolean(findRequestlyResponse(networkEvent)) : false
  );

  useEffect(() => {
    if (!isAjax) {
      setMatchedRule(false);
      return undefined;
    }

    const syncMatch = () => {
      setMatchedRule(Boolean(findRequestlyResponse(networkEvent)));
    };

    syncMatch();
    return subscribeExecutionEvents(syncMatch);
  }, [networkEvent, isAjax]);

  const graphQLOperationName = networkEvent?.metadata?.graphQLDetails?.operationName;

  return (
    <div className="table-cell-url-wrapper">
      {matchedRule ? <span className="table-cell-url-rule-dot" aria-label="Matched Requestly rule" /> : null}
      <span className="table-cell-url">{url}</span>
      {graphQLOperationName ? (
        <span className="table-cell-url-graphql-operation-name">{`(${graphQLOperationName})`}</span>
      ) : null}
    </div>
  );
};

export default NetworkUrlCell;
