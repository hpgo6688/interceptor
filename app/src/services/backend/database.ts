/**
 * Drop-in replacement for the parts of "services/backend/database" (Realtime Database) used by the app.
 * Backed by the local backend's tree API (/api/rtdb).
 */
import { backendRequest } from "./http";
import { nodeChanges } from "./realtime";

export type DatabaseLike = { readonly type: "database" };

export class DatabaseReference {
  readonly type = "database-ref" as const;
  readonly path: string;
  constructor(path: string) {
    this.path = path.split("/").filter(Boolean).join("/");
  }
  get key(): string | null {
    const parts = this.path.split("/");
    return parts[parts.length - 1] || null;
  }
  get parent(): DatabaseReference | null {
    const parts = this.path.split("/");
    return parts.length > 1 ? new DatabaseReference(parts.slice(0, -1).join("/")) : null;
  }
  toString(): string {
    return `local:/${this.path}`;
  }
}

export class DataSnapshot {
  constructor(public readonly ref: DatabaseReference, private readonly value: unknown) {}
  get key(): string | null {
    return this.ref.key;
  }
  val(): any {
    return this.value ?? null;
  }
  toJSON(): any {
    return this.val();
  }
  exists(): boolean {
    return this.value !== null && this.value !== undefined;
  }
  child(path: string): DataSnapshot {
    const parts = path.split("/").filter(Boolean);
    let cur: any = this.value;
    for (const part of parts) {
      cur = cur && typeof cur === "object" ? cur[part] : undefined;
    }
    return new DataSnapshot(child(this.ref, path), cur ?? null);
  }
  forEach(callback: (snapshot: DataSnapshot) => boolean | void): boolean {
    if (!this.value || typeof this.value !== "object") return false;
    for (const key of Object.keys(this.value as Record<string, unknown>)) {
      if (callback(this.child(key)) === true) return true;
    }
    return false;
  }
}

export function getDatabase(_app?: unknown, _url?: string): DatabaseLike {
  return { type: "database" };
}

export function ref(_db?: DatabaseLike | DatabaseReference, path = ""): DatabaseReference {
  if (_db instanceof DatabaseReference) {
    return new DatabaseReference([_db.path, path].filter(Boolean).join("/"));
  }
  return new DatabaseReference(path);
}

export function child(parent: DatabaseReference, path: string): DatabaseReference {
  return new DatabaseReference([parent.path, path].filter(Boolean).join("/"));
}

const readNode = async (target: DatabaseReference): Promise<unknown> => {
  const res = await backendRequest<{ value: unknown }>("GET", "/rtdb/value", { query: { path: target.path } });
  return res.value ?? null;
};

export async function get(target: DatabaseReference): Promise<DataSnapshot> {
  return new DataSnapshot(target, await readNode(target));
}

export async function set(target: DatabaseReference, value: unknown): Promise<void> {
  await backendRequest("PUT", "/rtdb/value", { query: { path: target.path }, body: { value: value ?? null } });
}

export async function update(target: DatabaseReference, values: Record<string, unknown>): Promise<void> {
  await backendRequest("PATCH", "/rtdb/value", { query: { path: target.path }, body: { value: values } });
}

export async function remove(target: DatabaseReference): Promise<void> {
  await backendRequest("DELETE", "/rtdb/value", { query: { path: target.path } });
}

/** Calls callback with a snapshot now and after each change at or near the path. Returns the unsubscribe function. */
export function onValue(
  target: DatabaseReference,
  callback: (snapshot: DataSnapshot) => void,
  errorCallback?: (error: unknown) => void
): () => void {
  let active = true;

  const refresh = async () => {
    try {
      const snapshot = await get(target);
      if (active) callback(snapshot);
    } catch (error) {
      if (active) errorCallback?.(error);
    }
  };

  void refresh();
  const unsubscribe = nodeChanges.subscribe({
    onEvent: (event) => {
      if (active && pathsRelated(event.path, target.path)) void refresh();
    },
    onReconnect: () => {
      if (active) void refresh();
    },
    onError: (error) => {
      if (active) errorCallback?.(error);
    },
  });

  return () => {
    active = false;
    unsubscribe();
  };
}

/** True when one path equals the other or is its ancestor or descendant (a change there can affect the value). */
const pathsRelated = (a: string, b: string): boolean =>
  a === b || a === "" || b === "" || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
