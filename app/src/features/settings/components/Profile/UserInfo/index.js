import React, { useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { Input } from "antd";
import { toast } from "utils/Toast.js";
import { getUserAuthDetails } from "store/slices/global/user/selectors";
import { updateUserProfile } from "./actions";
import { updateUsername } from "backend/auth/username";
import { globalActions } from "store/slices/global/slice";
import { trackUsernameUpdated } from "modules/analytics/events/misc/username";
import { getUser } from "backend/user/getUser";
import { RQButton } from "lib/design-system/components";

const UserInfo = () => {
  const dispatch = useDispatch();
  const user = useSelector(getUserAuthDetails);
  const uid = user?.details?.profile?.uid;

  const [userProfile, setUserProfile] = useState(() => ({
    displayName: user?.details?.profile?.displayName ?? "",
    username: user?.details?.username ?? "",
  }));
  const [usernameError, setUsernameError] = useState("");

  const [areChangesPending, setAreChangesPending] = useState(false);
  const [savingChanges, setSavingChanges] = useState(false);

  const userFullName = userProfile?.displayName ?? "";
  const username = userProfile?.username ?? "";
  const email = user?.details?.profile?.email ?? "";
  const isBrowserstackUser = !!userProfile?.browserstackId;

  // TODO: get user profile from redux
  useEffect(() => {
    if (!uid) {
      return;
    }

    // Initial values. Fetch full profile
    getUser(uid).then((profile) => {
      if (profile) {
        setUserProfile((prev) => ({
          ...(prev ?? {}),
          ...profile,
          displayName: profile.displayName || prev?.displayName || "",
          username: profile.username || prev?.username || "",
        }));
      }
    });
  }, [uid]);

  const handleOnUsernameChange = (nextUsername) => {
    setAreChangesPending(true);
    setUserProfile((prev) => ({ ...(prev ?? {}), username: nextUsername }));
  };

  const handleDisplayNameChange = (displayName) => {
    if (isBrowserstackUser) {
      return;
    }

    setAreChangesPending(true);
    setUserProfile((prev) => ({ ...(prev ?? {}), displayName }));
  };

  const handleSaveProfileOnClick = () => {
    if (!userFullName) {
      toast.warn("Name cannot be empty!");
      return;
    }

    setSavingChanges(true);

    Promise.all([
      updateUserProfile(user.details.profile.uid, {
        displayName: userFullName,
      }).then(() => {
        if (userFullName) {
          dispatch(globalActions.updateUserDisplayName(userFullName));
        }
      }),
      updateUsername(user?.details?.profile?.uid, username)
        .then(() => {
          trackUsernameUpdated(username, user?.details?.username);
          setUsernameError("");
          dispatch(
            globalActions.updateUsername({
              username: username,
            })
          );
        })
        .catch((err) => {
          setUsernameError(err.message);
          throw err;
        }),
    ])
      .then(() => {
        setAreChangesPending(false);
        setSavingChanges(false);
        toast.info("Profile saved");
      })
      .catch(() => {
        setAreChangesPending(false);
        setSavingChanges(false);
        toast.error("Error Saving Profile");
      });
  };

  return (
    <>
      <div className="profile-form-grid">
        <div className="profile-form-field">
          <label htmlFor="input-name">Name</label>
          <Input
            id="input-name"
            value={userFullName}
            disabled={isBrowserstackUser}
            placeholder="Full name"
            onChange={(e) => handleDisplayNameChange(e.target.value)}
          />
        </div>
        {email ? (
          <div className="profile-form-field">
            <label htmlFor="input-email">Email address</label>
            <Input id="input-email" placeholder="Email address" type="email" disabled value={email} />
          </div>
        ) : null}
        <div className="profile-form-field">
          <label htmlFor="input-username">Username</label>
          <Input
            id="input-username"
            placeholder="Username"
            value={username}
            onChange={(e) => handleOnUsernameChange(e.target.value)}
          />
          {usernameError ? <div className="profile-field-error">{usernameError}</div> : null}
        </div>
      </div>
      <div className="profile-form-actions">
        <RQButton type="primary" disabled={!areChangesPending} onClick={handleSaveProfileOnClick} loading={savingChanges}>
          {savingChanges ? "Saving" : "Save"}
        </RQButton>
      </div>
    </>
  );
};

export default UserInfo;
