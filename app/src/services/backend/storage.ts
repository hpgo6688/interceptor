/**
 * Drop-in replacement for the parts of "services/backend/storage" used by the app.
 * Files are stored by the local backend (/api/files). Reads need the signed-in user's token.
 */
import { backendBlob, backendRequest, encodePath } from "./http";

export type StorageLike = { readonly type: "storage" };

export class StorageReference {
  readonly type = "storage-ref" as const;
  readonly fullPath: string;
  constructor(fullPath: string) {
    this.fullPath = fullPath.split("/").filter(Boolean).join("/");
  }
  get name(): string {
    return this.fullPath.split("/").pop() ?? "";
  }
  get bucket(): string {
    return "local";
  }
}

export function getStorage(_app?: unknown): StorageLike {
  return { type: "storage" };
}

export function ref(_storage: StorageLike | StorageReference | undefined, path = ""): StorageReference {
  if (_storage instanceof StorageReference) {
    return new StorageReference([_storage.fullPath, path].filter(Boolean).join("/"));
  }
  return new StorageReference(path);
}

type UploadInput = Blob | ArrayBuffer | Uint8Array;

export async function uploadBytes(target: StorageReference, data: UploadInput, metadata?: { contentType?: string }) {
  const contentType = metadata?.contentType || (data instanceof Blob ? data.type : "") || "application/octet-stream";
  const res = await backendRequest<{ path: string; size: number }>("PUT", `/files/${encodePath(target.fullPath)}`, {
    raw: data,
    contentType,
  });
  return {
    ref: target,
    metadata: { fullPath: target.fullPath, name: target.name, size: res.size, contentType },
  };
}

export async function getBlob(target: StorageReference): Promise<Blob> {
  return backendBlob(`/files/${encodePath(target.fullPath)}`);
}

/**
 * Backend returns a public https URL. Files here need the session token, so the bytes are
 * fetched and exposed as an object URL. The URL only works in the current browser session.
 */
export async function getDownloadURL(target: StorageReference): Promise<string> {
  const blob = await getBlob(target);
  return URL.createObjectURL(blob);
}

export async function deleteObject(target: StorageReference): Promise<void> {
  await backendRequest("DELETE", `/files/${encodePath(target.fullPath)}`);
}
