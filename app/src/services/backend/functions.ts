/**
 * Replacement for "services/backend/functions" (httpsCallable). Every call goes to /api/fn/:name.
 * Functions that are not implemented yet reject with code "NOT_ENABLED".
 */
import { backendRequest } from "./http";

export type FunctionsLike = { readonly type: "functions" };

export function getFunctions(_app?: unknown, _region?: string): FunctionsLike {
  return { type: "functions" };
}

export function httpsCallable<TRequest = unknown, TResponse = unknown>(_functions: FunctionsLike, name: string) {
  return async (data?: TRequest): Promise<{ data: TResponse }> => {
    const result = await backendRequest<TResponse>("POST", `/fn/${encodeURIComponent(name)}`, {
      body: data ?? {},
    });
    return { data: result as TResponse };
  };
}
