import { WorkspaceMemberRole, WorkspaceType } from "features/workspaces/types";
import { useSelector } from "react-redux";
import { getUserAuthDetails } from "store/slices/global/user/selectors";
import { getActiveWorkspace } from "store/slices/workspaces/selectors";

export const useCurrentWorkspaceUserRole = (): { role: WorkspaceMemberRole | undefined } => {
  const user = useSelector(getUserAuthDetails);
  const activeWorkspace = useSelector(getActiveWorkspace);

  if (!user.loggedIn) {
    return { role: WorkspaceMemberRole.admin };
  }

  // Private workspace
  if (!activeWorkspace?.id) {
    return { role: WorkspaceMemberRole.admin };
  }

  // Single-user / local workspaces — creator has full access
  if (
    activeWorkspace?.workspaceType === WorkspaceType.LOCAL ||
    activeWorkspace?.workspaceType === WorkspaceType.LOCAL_STORAGE
  ) {
    return { role: WorkspaceMemberRole.admin };
  }

  const uid = user?.details?.profile?.uid || window.uid;
  const role = uid ? activeWorkspace?.members?.[uid]?.role : undefined;

  if (role) {
    return { role };
  }

  // Workspace creator/owner should always have admin permissions
  if (uid && activeWorkspace?.owner === uid) {
    return { role: WorkspaceMemberRole.admin };
  }

  return { role: undefined };
};
