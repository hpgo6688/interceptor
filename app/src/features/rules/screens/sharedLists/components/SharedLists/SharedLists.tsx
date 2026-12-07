import { useMemo, useState } from "react";
import { useFetchSharedLists } from "./hooks/useFetchSharedLists";
import { SharedListsContentHeader } from "./components/SharedListsContentHeader/SharedListsContentHeader";
import { SharedListsTable } from "./components/SharedListsTable/SharedListsTable";
import CreateSharedListCTA from "./components/CreateSharedListCTA";
import SpinnerCard from "components/misc/SpinnerCard";
import { SharedList } from "./types";
import "./sharedLists.scss";

export const SharedLists = () => {
  const [searchValue, setSearchValue] = useState("");
  const { sharedLists, isSharedListsLoading, triggerForceRender } = useFetchSharedLists();

  const filteredSharedLists = useMemo(() => {
    if (!sharedLists) return [];
    else {
      return sharedLists?.filter((list: SharedList) =>
        list.listName?.toLowerCase().includes(searchValue.toLowerCase())
      );
    }
  }, [sharedLists, searchValue]);

  if (isSharedListsLoading) {
    return <SpinnerCard customLoadingMessage="Loading Shared Lists" />;
  }

  if (sharedLists?.length) {
    return (
      <div>
        <SharedListsContentHeader
          searchValue={searchValue}
          handleSearchValueUpdate={(value: string) => setSearchValue(value)}
        />
        <SharedListsTable sharedLists={filteredSharedLists} forceRender={triggerForceRender} />
      </div>
    );
  } else return <CreateSharedListCTA />;
};
