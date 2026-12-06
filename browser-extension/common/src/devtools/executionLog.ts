import { RuleType } from "../types";
import { ExecutionEvent, RQNetworkEvent } from "./types";

const MAX_EVENTS = 1000;
const MATCH_WINDOW_MS = 15_000;

let events: ExecutionEvent[] = [];
const listeners = new Set<(event: ExecutionEvent) => void>();
let connected = false;
let heartbeatId = 0;

function ensureConnected() {
  if (connected || typeof chrome === "undefined" || !chrome.runtime?.connect) {
    return;
  }
  connected = true;

  const port = chrome.runtime.connect({ name: "rq_devtools" });
  heartbeatId = window.setInterval(() => {
    port.postMessage({ action: "heartbeat" });
  }, 15000);

  port.onDisconnect.addListener(() => {
    window.clearInterval(heartbeatId);
    connected = false;
  });

  port.onMessage.addListener((executionEvent: ExecutionEvent) => {
    if (!executionEvent?.requestURL) {
      return;
    }
    events.push(executionEvent);
    if (events.length > MAX_EVENTS) {
      events.splice(0, events.length - MAX_EVENTS);
    }
    listeners.forEach((listener) => listener(executionEvent));
  });

  port.postMessage({
    action: "registerDevTool",
    tabId: chrome.devtools.inspectedWindow.tabId,
  });
}

export function subscribeExecutionEvents(
  listener: (event: ExecutionEvent) => void,
  replay = false
): () => void {
  ensureConnected();
  listeners.add(listener);
  if (replay) {
    events.slice().forEach(listener);
  }
  return () => {
    listeners.delete(listener);
  };
}

function normalizeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith("/")) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.href;
  } catch (e) {
    return url;
  }
}

interface ResponseRuleValue {
  type?: string;
  value?: unknown;
}

export interface RequestlyResponseMatch {
  body: string;
  ruleName: string;
  ruleId: string;
}

export function findRequestlyResponse(networkEvent: RQNetworkEvent): RequestlyResponseMatch | null {
  const requestUrl = normalizeUrl(networkEvent.request?.url || "");
  const method = (networkEvent.request?.method || "").toUpperCase();
  const started = Date.parse(networkEvent.startedDateTime || "");
  const finish = Number.isNaN(started) ? Number.NaN : started + (networkEvent.time || 0);

  let best: ExecutionEvent | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;

  for (const event of events) {
    if (event.rule?.ruleType !== RuleType.RESPONSE) {
      continue;
    }
    if ((event.requestMethod || "").toUpperCase() !== method) {
      continue;
    }
    if (normalizeUrl(event.requestURL || "") !== requestUrl) {
      continue;
    }

    if (Number.isNaN(finish)) {
      best = event;
      continue;
    }

    const delta = Math.abs((event.timestamp || 0) - finish);
    if (delta > MATCH_WINDOW_MS || delta >= bestDelta) {
      continue;
    }
    best = event;
    bestDelta = delta;
  }

  if (!best?.rule?.id) {
    return null;
  }

  if (typeof best.responseBody === "string") {
    return { body: best.responseBody, ruleName: best.rule?.name || "", ruleId: best.rule.id };
  }

  const response = (best.rule?.pairs?.[0] as { response?: ResponseRuleValue } | undefined)?.response;
  if (response?.type === "static" && typeof response.value === "string") {
    return { body: response.value, ruleName: best.rule?.name || "", ruleId: best.rule.id };
  }

  // Matched a response rule but no captured/static body yet — still expose the rule for editing.
  return { body: "", ruleName: best.rule?.name || "", ruleId: best.rule.id };
}

export function updateCachedResponseBody(ruleId: string, requestURL: string, requestMethod: string, responseBody: string) {
  const url = normalizeUrl(requestURL);
  const method = (requestMethod || "").toUpperCase();

  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event.rule?.id !== ruleId) {
      continue;
    }
    if ((event.requestMethod || "").toUpperCase() !== method) {
      continue;
    }
    if (normalizeUrl(event.requestURL || "") !== url) {
      continue;
    }
    events[i] = { ...event, responseBody };
    return;
  }
}

/** Remember a Response rule created/saved from DevTools so the Requestly Response tab stays linked. */
export function rememberResponseRuleForRequest(
  networkEvent: RQNetworkEvent,
  rule: { id: string; name?: string; ruleType?: string },
  responseBody: string
): void {
  const executionEvent: ExecutionEvent = {
    requestURL: networkEvent.request?.url || "",
    requestType: "fetch",
    requestMethod: networkEvent.request?.method || "GET",
    timestamp: Date.now(),
    rule: rule as ExecutionEvent["rule"],
    modification: "",
    responseBody,
  };
  events.push(executionEvent);
  if (events.length > MAX_EVENTS) {
    events.splice(0, events.length - MAX_EVENTS);
  }
  listeners.forEach((listener) => listener(executionEvent));
}

export function formatResponseBody(content: string): string {
  try {
    return JSON.stringify(JSON.parse(content), null, 2);
  } catch (e) {
    return content;
  }
}
