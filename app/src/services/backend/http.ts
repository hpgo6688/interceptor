/**
 * HTTP client for the local backend (local-auth-server). Shared by the Firestore, Storage,
 * Realtime Database and Functions replacements in this folder.
 */
import { LOCAL_AUTH_TOKEN_KEY, LOCAL_AUTH_URL } from "features/localAuth/config";

export class BackendError extends Error {
  constructor(public code: string, message: string, public status: number) {
    super(message);
    this.name = "BackendError";
  }
}

const getToken = (): string | null => {
  try {
    return localStorage.getItem(LOCAL_AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
};

const buildUrl = (path: string, query?: Record<string, string>) => {
  const qs = query ? `?${new URLSearchParams(query).toString()}` : "";
  return `${LOCAL_AUTH_URL}/api${path}${qs}`;
};

const authHeaders = (): Record<string, string> => {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
};

const toError = async (res: Response): Promise<BackendError> => {
  const body = await res.json().catch(() => ({}));
  return new BackendError(body?.code ?? "UNKNOWN", body?.message ?? res.statusText, res.status);
};

interface RequestOptions {
  query?: Record<string, string>;
  body?: unknown;
  /** Raw bytes for file uploads. Used instead of body. */
  raw?: Blob | ArrayBuffer | Uint8Array;
  contentType?: string;
}

export const backendRequest = async <T = any>(method: string, path: string, opts: RequestOptions = {}): Promise<T> => {
  const headers: Record<string, string> = { ...authHeaders() };
  let body: BodyInit | undefined;
  if (opts.raw !== undefined) {
    body = opts.raw as BodyInit;
    headers["Content-Type"] = opts.contentType ?? "application/octet-stream";
  } else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers["Content-Type"] = "application/json";
  }

  let res: Response;
  try {
    res = await fetch(buildUrl(path, opts.query), { method, headers, body });
  } catch {
    throw new BackendError("NETWORK_ERROR", "Cannot reach the local backend. Is it running?", 0);
  }
  if (!res.ok) {
    throw await toError(res);
  }
  return (await res.json().catch(() => undefined)) as T;
};

export const backendBlob = async (path: string): Promise<Blob> => {
  let res: Response;
  try {
    res = await fetch(buildUrl(path), { headers: authHeaders() });
  } catch {
    throw new BackendError("NETWORK_ERROR", "Cannot reach the local backend. Is it running?", 0);
  }
  if (!res.ok) {
    throw await toError(res);
  }
  return res.blob();
};

/**
 * Opens a Server-Sent Events stream (fetch based, so the Authorization header can be sent).
 * Calls onMessage with each `data:` payload. Reconnects with backoff until the returned stop() is called.
 * onOpen runs after every successful connection, so callers can re-read state they might have missed.
 */
export const openEventStream = (
  path: string,
  query: Record<string, string>,
  handlers: { onMessage: (data: string) => void; onOpen?: () => void; onError?: (error: unknown) => void }
): (() => void) => {
  const controller = new AbortController();
  let stopped = false;

  const run = async () => {
    let attempt = 0;
    while (!stopped) {
      try {
        const res = await fetch(buildUrl(path, query), { headers: authHeaders(), signal: controller.signal });
        if (!res.ok || !res.body) {
          throw await toError(res);
        }
        attempt = 0;
        handlers.onOpen?.();

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!stopped) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let idx = buffer.indexOf("\n\n");
          while (idx >= 0) {
            const chunk = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            for (const line of chunk.split("\n")) {
              if (line.startsWith("data: ")) handlers.onMessage(line.slice(6));
            }
            idx = buffer.indexOf("\n\n");
          }
        }
      } catch (error) {
        if (stopped) return;
        handlers.onError?.(error);
      }
      if (stopped) return;
      await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * 2 ** attempt, 15000)));
      attempt++;
    }
  };

  void run();
  return () => {
    stopped = true;
    controller.abort();
  };
};

export const encodePath = (path: string) =>
  path
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
