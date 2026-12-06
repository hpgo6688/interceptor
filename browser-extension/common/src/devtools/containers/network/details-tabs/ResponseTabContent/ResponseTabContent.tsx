import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RQNetworkEvent, RuleEditorUrlFragment } from "../../../../types";
import {
  createRule,
  generateRuleName,
  getBaseUrl,
  getHostFromUrl,
  getPageOrigin,
  isContentBodyEditable,
} from "../../../../utils";
import { Button, Collapse, Segmented, Space, Tooltip } from "antd";
import { SourceKey, SourceOperator } from "../../../../../types";
import { CheckOutlined, CopyOutlined, EditOutlined } from "@ant-design/icons";
import copy from "copy-to-clipboard";
import CodeMirror, { EditorView } from "@uiw/react-codemirror";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { markdown } from "@codemirror/lang-markdown";
import { vscodeDark } from "@uiw/codemirror-theme-vscode";
import useLocalStorageState from "../../../../hooks/useLocalStorageState";
import {
  findRequestlyResponse,
  formatResponseBody,
  rememberResponseRuleForRequest,
  subscribeExecutionEvents,
  updateCachedResponseBody,
} from "../../../../executionLog";
import { saveRequestlyResponseRule } from "../../../../saveRequestlyResponseRule";
import {
  GROUP_BY_DOMAIN_STORAGE_KEY,
  GROUP_DOMAIN_SOURCE_STORAGE_KEY,
  GroupDomainSource,
  READABLE_RULE_TITLE_STORAGE_KEY,
} from "../../../../networkSettingsKeys";
import "./responseTabContent.scss";

interface Props {
  networkEvent: RQNetworkEvent;
}

const RESPONSE_VIEW_STORAGE_KEY = "networkResponseView";
const RESPONSE_VIEW_NETWORK = "network";
const RESPONSE_VIEW_REQUESTLY = "requestly";

const getDevtoolsStore = (): Record<string, string> => {
  try {
    return JSON.parse(window.localStorage.getItem("rq-devtools") || "{}");
  } catch (e) {
    return {};
  }
};

const getDevtoolsSettingFlag = (key: string): boolean => getDevtoolsStore()[key] === "true";

const getGroupDomainSource = (): GroupDomainSource =>
  getDevtoolsStore()[GROUP_DOMAIN_SOURCE_STORAGE_KEY] === "site" ? "site" : "api";

const resolveGroupDomainName = async (requestUrl: string): Promise<string | undefined> => {
  if (!getDevtoolsSettingFlag(GROUP_BY_DOMAIN_STORAGE_KEY)) {
    return undefined;
  }
  if (getGroupDomainSource() === "site") {
    try {
      const pageOrigin = await getPageOrigin();
      return getHostFromUrl(pageOrigin);
    } catch (e) {
      return getHostFromUrl(requestUrl);
    }
  }
  return getHostFromUrl(requestUrl);
};

const mimeTypeToLangugageMap: { [mimeType: string]: any } = {
  "application/json": json(),
  "text/javascript": javascript({ jsx: false }),
  "application/javascript": javascript({ jsx: false }),
  "text/html": html(),
  "text/css": css(),
};

const getEditorLanguageFromMimeType = (mimeType: string) => {
  const language = mimeTypeToLangugageMap[mimeType.toLowerCase().split(";")?.[0]];

  return language || markdown();
};

const commonExtensions = [EditorView.lineWrapping];

const ResponseTabContent: React.FC<Props> = ({ networkEvent }) => {
  const [response, setResponse] = useState("");
  const [requestlyMatch, setRequestlyMatch] = useState<ReturnType<typeof findRequestlyResponse>>(null);
  const [requestlyDraft, setRequestlyDraft] = useState("");
  const [savedDraft, setSavedDraft] = useState("");
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState("");
  const [ruleNameCopied, setRuleNameCopied] = useState(false);
  const ruleNameCopiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [editorExtensions, setEditorExtensions] = useState([...commonExtensions, markdown()]);
  const [storedView, setStoredView] = useLocalStorageState(RESPONSE_VIEW_STORAGE_KEY, RESPONSE_VIEW_NETWORK);
  const responseView = storedView === RESPONSE_VIEW_REQUESTLY ? RESPONSE_VIEW_REQUESTLY : RESPONSE_VIEW_NETWORK;
  const isRequestlyView = responseView === RESPONSE_VIEW_REQUESTLY;
  const isDirty = isRequestlyView && requestlyDraft !== savedDraft;
  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;

  useEffect(() => {
    networkEvent.getContent((content) => {
      if (content) {
        try {
          setResponse(JSON.stringify(JSON.parse(content), null, 2) || "");
        } catch (e) {
          setResponse(content);
        }
      } else {
        setResponse("");
      }

      const language = getEditorLanguageFromMimeType(networkEvent.response?.content?.mimeType);
      setEditorExtensions([...commonExtensions, language]);
    });
  }, [networkEvent]);

  useEffect(() => {
    const applyMatch = (
      match: ReturnType<typeof findRequestlyResponse>,
      preserveDirtyDraft: boolean,
      networkBodyFallback = ""
    ) => {
      setRequestlyMatch(match);
      if (preserveDirtyDraft && isDirtyRef.current) {
        return;
      }
      const nextDraft = match
        ? formatResponseBody(match.body)
        : networkBodyFallback
        ? formatResponseBody(networkBodyFallback)
        : "";
      setRequestlyDraft(nextDraft);
      setSavedDraft(nextDraft);
      setSaveStatus("idle");
      setSaveError("");
    };

    applyMatch(findRequestlyResponse(networkEvent), false, response);

    const unsubscribe = subscribeExecutionEvents(() => {
      applyMatch(findRequestlyResponse(networkEvent), true, response);
    });
    return unsubscribe;
    // Seed from network body when it arrives, but don't wipe in-progress edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [networkEvent]);

  useEffect(() => {
    if (requestlyMatch || isDirtyRef.current || !response) {
      return;
    }
    const nextDraft = formatResponseBody(response);
    setRequestlyDraft(nextDraft);
    setSavedDraft(nextDraft);
  }, [response, requestlyMatch]);

  const displayedResponse = isRequestlyView ? requestlyDraft : response;
  const hasRequestlyResponseContent = Boolean((requestlyDraft || "").trim());

  const displayedExtensions = useMemo(() => {
    if (!isRequestlyView) {
      return editorExtensions;
    }
    try {
      JSON.parse(requestlyDraft || "{}");
      return [...commonExtensions, json()];
    } catch (e) {
      return editorExtensions;
    }
  }, [isRequestlyView, requestlyDraft, editorExtensions]);

  const saveRequestlyResponse = useCallback(async (): Promise<void> => {
    if (!isRequestlyView) {
      return;
    }
    if (saveStatus === "saving") {
      return;
    }

    const bodyToSave = requestlyDraft || response || "";
    setSaveStatus("saving");
    setSaveError("");
    try {
      const groupByDomain = getDevtoolsSettingFlag(GROUP_BY_DOMAIN_STORAGE_KEY);
      const savedRule = await saveRequestlyResponseRule({
        ruleId: requestlyMatch?.ruleId,
        responseBody: bodyToSave,
        requestUrl: networkEvent.request.url,
        requestMethod: networkEvent.request.method,
        statusCode: networkEvent.response?.status,
        graphQLOperationName: networkEvent.metadata?.graphQLDetails?.operationName,
        groupByDomain,
        groupDomainName: groupByDomain ? await resolveGroupDomainName(networkEvent.request.url) : undefined,
        readableRuleTitle: getDevtoolsSettingFlag(READABLE_RULE_TITLE_STORAGE_KEY),
      });

      if (requestlyMatch?.ruleId === savedRule.id) {
        updateCachedResponseBody(
          savedRule.id,
          networkEvent.request.url,
          networkEvent.request.method,
          bodyToSave
        );
      } else {
        rememberResponseRuleForRequest(networkEvent, savedRule, bodyToSave);
      }

      const formattedBody = formatResponseBody(bodyToSave);
      setRequestlyDraft(formattedBody);
      setSavedDraft(formattedBody);
      setRequestlyMatch({
        ruleId: savedRule.id,
        ruleName: savedRule.name || "",
        body: bodyToSave,
      });
      setSaveStatus("saved");
    } catch (e) {
      setSaveStatus("error");
      setSaveError(e instanceof Error ? e.message : "Failed to save rule");
    }
  }, [isRequestlyView, requestlyMatch, requestlyDraft, response, networkEvent, saveStatus]);

  useEffect(() => {
    if (saveStatus !== "saved") {
      return undefined;
    }
    const timeoutId = window.setTimeout(() => {
      setSaveStatus("idle");
    }, 3000);
    return () => window.clearTimeout(timeoutId);
  }, [saveStatus]);

  useEffect(() => {
    if (!isRequestlyView) {
      return undefined;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        event.stopPropagation();
        void saveRequestlyResponse();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isRequestlyView, saveRequestlyResponse]);

  const editResponseBody = useCallback(() => {
    createRule(
      RuleEditorUrlFragment.RESPONSE,
      (rule) => {
        const baseUrl = getBaseUrl(networkEvent.request.url);
        rule.pairs[0].source = {
          key: SourceKey.URL,
          operator: SourceOperator.CONTAINS,
          value: baseUrl,
        };
        // @ts-ignore
        rule.pairs[0].response = {
          type: "static",
          value: response || "{}",
          resourceType: "restApi",
          statusCode: "",
        };

        if (networkEvent?.metadata?.graphQLDetails) {
          const { operationName } = networkEvent.metadata.graphQLDetails;

          rule.pairs[0].source.filters = [
            // @ts-ignore
            {
              requestPayload: {
                key: "operationName",
                value: operationName,
              },
            },
          ];

          // @ts-ignore
          rule.pairs[0].response.resourceType = "graphqlApi";
        }

        rule.name = generateRuleName("Modify Response Body");
        rule.description = `Modify Response Body of ${baseUrl}`;
      },
      ""
    );
  }, [networkEvent, response]);

  useEffect(() => {
    return () => {
      if (ruleNameCopiedTimerRef.current) {
        clearTimeout(ruleNameCopiedTimerRef.current);
      }
    };
  }, []);

  const copyRuleName = useCallback(
    (event?: React.MouseEvent) => {
      event?.preventDefault();
      event?.stopPropagation();
      const textToCopy = requestlyMatch?.ruleName || requestlyMatch?.ruleId;
      if (!textToCopy) {
        return;
      }

      const copied = copy(textToCopy);
      if (!copied) {
        return;
      }

      setRuleNameCopied(true);
      if (ruleNameCopiedTimerRef.current) {
        clearTimeout(ruleNameCopiedTimerRef.current);
      }
      ruleNameCopiedTimerRef.current = setTimeout(() => {
        setRuleNameCopied(false);
        ruleNameCopiedTimerRef.current = null;
      }, 1500);
    },
    [requestlyMatch]
  );

  const renderEditResponseBodyButton = useCallback(() => {
    if (isContentBodyEditable(networkEvent._resourceType)) {
      return (
        <Button
          onClick={(e) => {
            editResponseBody();
            e.stopPropagation();
          }}
          icon={<EditOutlined />}
        >
          Edit Response Body
        </Button>
      );
    }

    return (
      <Tooltip title="Only XHR/Fetch requests can be modified">
        <Button disabled icon={<EditOutlined />}>
          Edit Response Body
        </Button>
      </Tooltip>
    );
  }, [networkEvent, editResponseBody]);

  return (
    <div className="response-tab-content">
      <Collapse bordered={false}>
        <Collapse.Panel
          collapsible="icon"
          key="response-body"
          showArrow={false}
          header={
            <Space size={8} className="response-body-header" onClick={(e) => e.stopPropagation()}>
              <Segmented
                size="small"
                className="response-body-view-switch"
                value={responseView}
                onChange={(value) => setStoredView(String(value))}
                options={[
                  { label: "Response Body", value: RESPONSE_VIEW_NETWORK },
                  {
                    label: (
                      <span className="requestly-response-option-label">
                        Requestly Response
                        {hasRequestlyResponseContent ? (
                          <span className="requestly-response-option-dot" aria-hidden />
                        ) : null}
                      </span>
                    ),
                    value: RESPONSE_VIEW_REQUESTLY,
                  },
                ]}
              />
              {isRequestlyView && (requestlyMatch?.ruleName || requestlyMatch?.ruleId) ? (
                <Tooltip title={ruleNameCopied ? "Copied" : requestlyMatch.ruleName || requestlyMatch.ruleId}>
                  <button
                    type="button"
                    className="requestly-response-copy-rule"
                    aria-label="Copy rule name"
                    onClick={copyRuleName}
                  >
                    {ruleNameCopied ? <CheckOutlined /> : <CopyOutlined />}
                  </button>
                </Tooltip>
              ) : null}
              {isRequestlyView && saveStatus === "saved" && !isDirty ? (
                <span className="requestly-response-save-status">Saved</span>
              ) : null}
              {isRequestlyView && saveStatus === "error" ? (
                <span className="requestly-response-save-status is-error" title={saveError}>
                  {saveError || "Save failed"}
                </span>
              ) : null}
            </Space>
          }
          extra={renderEditResponseBodyButton()}
        ></Collapse.Panel>
      </Collapse>
      <CodeMirror
        basicSetup={{
          lineNumbers: true,
          syntaxHighlighting: true,
        }}
        theme={vscodeDark}
        value={displayedResponse}
        height="95%"
        extensions={displayedExtensions}
        readOnly={!isRequestlyView}
        onChange={(value) => {
          if (!isRequestlyView) {
            return;
          }
          setRequestlyDraft(value);
          if (saveStatus === "saved" || saveStatus === "error") {
            setSaveStatus("idle");
            setSaveError("");
          }
        }}
      />
    </div>
  );
};

export default ResponseTabContent;
