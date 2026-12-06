import { clearCurrentlyActiveWorkspace } from "actions/TeamWorkspaceActions";
import { useEffect, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { collection, getFirestore, onSnapshot, query, where } from "services/backend/firestore";
import Logger from "lib/logger";
import { toast } from "utils/Toast";
import APP_CONSTANTS from "config/constants";
import { submitAttrUtil } from "utils/AnalyticsUtils";
import * as Sentry from "@sentry/react";
import { getAppMode } from "store/selectors";
import { getUserAuthDetails } from "store/slices/global/user/selectors";
import { getActiveWorkspaceId } from "store/slices/workspaces/selectors";
import { Workspace, WorkspaceType } from "features/workspaces/types";

const db = getFirestore();

const splitMembersBasedOnRoles = (members: any) => {
  const result: any = {};
  Object.values(members).forEach((member: any) => {
    if (!result[member.role]) {
      result[member.role] = [];
    }
    result[member.role].push(member);
  });
  return result;
};

const normalizeWorkspaceType = (raw: unknown): WorkspaceType => {
  if (raw === WorkspaceType.LOCAL) return WorkspaceType.LOCAL;
  if (raw === WorkspaceType.PERSONAL) return WorkspaceType.PERSONAL;
  if (raw === WorkspaceType.LOCAL_STORAGE) return WorkspaceType.LOCAL_STORAGE;
  // Legacy local-auth writes used lowercase "shared".
  if (raw === WorkspaceType.SHARED || raw === "shared") return WorkspaceType.SHARED;
  return WorkspaceType.SHARED;
};

export const useFetchTeamWorkspaces = () => {
  const dispatch = useDispatch();
  const user = useSelector(getUserAuthDetails);
  const activeWorkspaceId = useSelector(getActiveWorkspaceId);
  const appMode = useSelector(getAppMode);

  const [sharedWorkspaces, setSharedWorkspaces] = useState<Workspace[]>([]);
  // false until the first teams snapshot arrives — prevents wiping Redux with [].
  const [hasFetchedTeams, setHasFetchedTeams] = useState(false);

  const activeWorkspaceIdRef = useRef(activeWorkspaceId);
  activeWorkspaceIdRef.current = activeWorkspaceId;

  useEffect(() => {
    const uid = user?.details?.profile?.uid;

    if (!user?.loggedIn || !uid) {
      setSharedWorkspaces([]);
      setHasFetchedTeams(false);
      return;
    }

    const q = query(collection(db, "teams"), where(`members.${uid}.role`, "in", ["admin", "write", "read"]));

    const unsubscribe = onSnapshot(
      q,
      (querySnapshot) => {
        const records = querySnapshot.docs
          .map((team) => {
            const teamData = team.data();
            if (!teamData || teamData.deleted) return null;

            if (!teamData.archived && teamData.appsumo) {
              submitAttrUtil(APP_CONSTANTS.GA_EVENTS.ATTR.SESSION_REPLAY_LIFETIME_REDEEMED, true);
            }

            if (teamData?.workspaceType === WorkspaceType.LOCAL) {
              return null;
            }

            const members = teamData.members || {};
            const membersPerRole = splitMembersBasedOnRoles(members);

            const createdAtRaw = teamData.createdAt;
            const createdAt =
              typeof createdAtRaw === "number"
                ? createdAtRaw
                : typeof createdAtRaw === "string"
                ? Date.parse(createdAtRaw) || undefined
                : undefined;

            const formattedTeamData: Workspace = {
              id: team.id,
              name: teamData.name,
              owner: teamData.owner,
              archived: teamData.archived,
              subscriptionStatus: teamData.subscriptionStatus,
              accessCount: Object.keys(members).length || 0,
              adminCount: membersPerRole.admin?.length || 0,
              members,
              appsumo: teamData?.appsumo || null,
              workspaceType: normalizeWorkspaceType(teamData?.workspaceType),
              createdAt,
            };

            if (teamData?.browserstackDetails) {
              (formattedTeamData as any).browserstackDetails = {
                groupId: teamData.browserstackDetails?.groupId,
                subGroupId: teamData.browserstackDetails?.subGroupId,
              };
            }

            if (teamData?.migratedToArc) {
              (formattedTeamData as any).migratedToArc = teamData.migratedToArc;
            }

            return formattedTeamData;
          })
          .filter(Boolean) as Workspace[];

        setSharedWorkspaces(records);
        setHasFetchedTeams(true);

        const currentActiveId = activeWorkspaceIdRef.current;
        if (!currentActiveId) return;

        const found = records.find((team) => team.id === currentActiveId);

        Logger.log("DBG: availableTeamsListener", {
          teamFound: found,
          fetchedRecords: records,
          activeWorkspaceId: currentActiveId,
          hasUserRemovedHimselfRecently: (window as any).hasUserRemovedHimselfRecently,
        });

        // Only kick out when other teams loaded but the active one is missing.
        if (!found && records.length > 0) {
          Sentry.captureException(new Error(`No workspace found`), {
            extra: {
              activeWorkspaceId: currentActiveId,
              hasUserRemovedHimselfRecently: (window as any).hasUserRemovedHimselfRecently,
            },
          });

          if (!(window as any).hasUserRemovedHimselfRecently) {
            alert("You no longer have access to this workspace. Please contact your team admin.");
          }

          clearCurrentlyActiveWorkspace(dispatch, appMode);
          toast.info("Verifying storage checksum");
          setTimeout(() => {
            window.location.reload();
          }, 4000);
        }
      },
      (error) => {
        console.log("DBG: availableTeams Query -> error", error);
        Logger.error(error);
        setHasFetchedTeams(true);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [appMode, dispatch, user?.details?.profile?.uid, user?.loggedIn]);

  return {
    sharedWorkspaces,
    hasFetchedTeams,
  };
};
