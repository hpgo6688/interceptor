import { useEffect } from "react";
import { useFetchTeamWorkspaces } from "./useFetchTeamWorkspaces";
import { useDispatch, useSelector } from "react-redux";
import { workspaceActions } from "store/slices/workspaces/slice";
import { useActiveWorkspacesMembersListener } from "./useActiveWorkspaceMembersListener";
import { getUserAuthDetails } from "store/slices/global/user/selectors";
import { getActiveWorkspace } from "store/slices/workspaces/selectors";
import { WorkspaceType } from "features/workspaces/types";
import { getAppMode } from "store/selectors";
import { clearCurrentlyActiveWorkspace } from "actions/TeamWorkspaceActions";
import { captureException } from "@sentry/react";

export const useWorkspaceFetcher = () => {
  const dispatch = useDispatch();
  const user = useSelector(getUserAuthDetails);
  const activeWorkspace = useSelector(getActiveWorkspace);
  const appMode = useSelector(getAppMode);

  const { sharedWorkspaces, hasFetchedTeams } = useFetchTeamWorkspaces();
  useActiveWorkspacesMembersListener();

  useEffect(() => {
    // Wait for the first teams snapshot so we don't wipe persisted/optimistic
    // workspaces with [] on mount or right after login.
    if (!hasFetchedTeams) return;

    try {
      dispatch(workspaceActions.setAllWorkspaces([...sharedWorkspaces]));
    } catch (e) {
      captureException(e);
    }
  }, [dispatch, sharedWorkspaces, hasFetchedTeams]);

  useEffect(() => {
    if (!user.loggedIn) {
      if (!activeWorkspace || activeWorkspace?.workspaceType === WorkspaceType.SHARED) {
        clearCurrentlyActiveWorkspace(dispatch, appMode);
      }
    }
  }, [activeWorkspace, appMode, dispatch, user.loggedIn]);
};
