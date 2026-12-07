import React, { useState } from "react";
import { Avatar } from "antd";
import UserInfo from "./UserInfo";
import { getUserAuthDetails } from "store/slices/global/user/selectors";
import { getUserAvatarUrl } from "utils/ImageUtils";
import { redirectToDeleteAccount, redirectToSignDPA } from "../../../../utils/RedirectionUtils";
import { handleForgotPasswordButtonOnClick } from "features/onboarding/components/auth/components/Form/actions";
import { RQButton } from "lib/design-system/components";
import { useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import "./index.scss";

const ManageAccount = () => {
  const user = useSelector(getUserAuthDetails);
  const navigate = useNavigate();
  const [isChangePasswordLoading, setIsChangePasswordLoading] = useState(false);

  const userImageSrc = getUserAvatarUrl(user.details.profile.email, user.details.profile.photoURL);
  const userDisplayName = user.details.profile.displayName ? user.details.profile.displayName : "User";

  return (
    <div className="profile-settings-container">
      <div className="profile-settings-wrapper">
        <div className="settings-header header">Profile</div>
        <p className="text-gray text-sm settings-caption">Manage your account details and security preferences.</p>

        <div className="profile-identity">
          <Avatar size={56} src={userImageSrc} alt={userDisplayName} />
          <div>
            <div className="title">{userDisplayName}</div>
            {user.details.profile.email ? (
              <div className="profile-identity-meta">{user.details.profile.email}</div>
            ) : null}
          </div>
        </div>

        <UserInfo />

        <div className="profile-account-actions">
          <div className="profile-action-row">
            <div className="profile-action-copy">
              <div className="title">Password</div>
              <p className="profile-action-caption">Send a reset link to your email address.</p>
            </div>
            <RQButton
              type="default"
              loading={isChangePasswordLoading}
              onClick={() => {
                handleForgotPasswordButtonOnClick(
                  null,
                  user.details.profile.email,
                  () => setIsChangePasswordLoading(true),
                  () => setIsChangePasswordLoading(false)
                );
              }}
            >
              Change password
            </RQButton>
          </div>

          <div className="profile-action-row">
            <div className="profile-action-copy">
              <div className="title">Data processing agreement</div>
              <p className="profile-action-caption">Request a signed DPA for your organization.</p>
            </div>
            <RQButton type="default" onClick={() => redirectToSignDPA(navigate, { newTab: true })}>
              Request DPA
            </RQButton>
          </div>

          <div className="profile-action-row">
            <div className="profile-action-copy">
              <div className="title">Delete account</div>
              <p className="profile-action-caption">Request permanent deletion of your account and data.</p>
            </div>
            <RQButton type="default" onClick={() => redirectToDeleteAccount(navigate, { newTab: true })}>
              Request deletion
            </RQButton>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ManageAccount;
