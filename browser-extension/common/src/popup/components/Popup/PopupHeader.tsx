import React, { useCallback } from "react";
import { Button, Col, Row, Switch, Typography, Tooltip } from "antd";
import config from "../../../config";
import { EVENT, sendEvent } from "../../events";
import { useExtensionSession } from "./useExtensionSession";

interface PopupHeaderProps {
  isExtensionEnabled: boolean;
  handleToggleExtensionStatus: (newStatus: boolean) => void;
}

const PopupHeader: React.FC<PopupHeaderProps> = ({ isExtensionEnabled, handleToggleExtensionStatus }) => {
  const session = useExtensionSession();
  const isSignedIn = !!session?.loggedIn;
  const workspaceLabel = isSignedIn ? session.workspaceName || "Private Workspace" : "Local rules";
  const accountLabel = session?.displayName || "Signed in";

  const openApp = useCallback((path = "") => {
    window.open(`${config.WEB_URL}${path}${path.includes("?") ? "&" : "?"}source=popup`, "_blank");
    sendEvent(EVENT.OPEN_APP_CLICKED, { target: path || "home" });
  }, []);

  const onOpenAppButtonClick = useCallback(() => {
    openApp();
  }, [openApp]);

  const onSignInClick = useCallback(() => {
    openApp("/signin");
  }, [openApp]);

  return (
    <div className="popup-header">
      <div className="popup-header-workspace-section">
        <img className="product-logo" src="/resources/images/48x48.png" />
        <div className="popup-header-workspace-details">
          <Tooltip title={workspaceLabel} placement="bottomLeft">
            <Typography.Text strong className="popup-header-workspace-name">
              {workspaceLabel}
            </Typography.Text>
          </Tooltip>
          {isSignedIn ? (
            <div className="popup-header-workspace-meta">
              <Typography.Text className="text-gray">{accountLabel}</Typography.Text>
              <Button type="link" className="popup-header-workspace-switch-btn" onClick={onOpenAppButtonClick}>
                Switch
              </Button>
            </div>
          ) : (
            <Button type="link" className="popup-header-workspace-switch-btn" onClick={onSignInClick}>
              Sign in
            </Button>
          )}
        </div>
      </div>

      <Row align="middle" gutter={16} className="popup-header-actions">
        <Col>
          <Row align="middle">
            <Tooltip
              open={!isExtensionEnabled}
              title="Please switch on the Requestly extension. When paused, rules won't be applied and sessions won't be recorded."
              overlayClassName="enable-extension-tooltip"
              color="var(--neutrals-black)"
              overlayInnerStyle={{ fontSize: "14px" }}
            >
              <Switch
                checked={isExtensionEnabled}
                onChange={handleToggleExtensionStatus}
                size="small"
                className="pause-switch"
              />
            </Tooltip>
            <Typography.Text>{`Requestly ${isExtensionEnabled ? "running" : "paused"}`}</Typography.Text>
          </Row>
        </Col>
        <Col>
          <Button type="primary" className="open-app-btn" onClick={onOpenAppButtonClick}>
            Open app
          </Button>
        </Col>
      </Row>
    </div>
  );
};

export default PopupHeader;
