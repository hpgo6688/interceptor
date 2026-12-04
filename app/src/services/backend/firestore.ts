/**
 * Drop-in replacement for the parts of "services/backend/firestore" used by the app.
 * Same function names and shapes, backed by the local backend's document API (/api/db).
 *
 * Differences that matter:
 *  - Timestamp values are stored as milliseconds (number). Timestamp.toJSON() returns milliseconds.
 *  - Transactions check the versions of the documents they write (optimistic concurrency).
 *    Documents that are only read are not checked.
 *  - Realtime listeners re-read the query or document when the server reports a change.
 */
import { BackendError, backendRequest } from "./http";
import { documentChanges } from "./realtime";

export type DocumentData = Record<string, any>;
export type SetOptions = { merge?: boolean };
export type Firestore = { readonly type: "firestore" };
export type QueryConstraint = WhereConstraint | OrderByConstraint | LimitConstraint | StartAfterConstraint;

type WhereConstraint = { kind: "where"; field: string; op: string; value: unknown };
type OrderByConstraint = { kind: "orderBy"; field: string; direction: "asc" | "desc" };
type LimitConstraint = { kind: "limit"; count: number };
type StartAfterConstraint = { kind: "startAfter"; snapshot: { get(field: string): unknown } };

// --- values ----------------------------------------------------------------

export class Timestamp {
  constructor(public readonly seconds: number, public readonly nanoseconds: number) {}

  static now(): Timestamp {
    return Timestamp.fromMillis(Date.now());
  }

  static fromMillis(ms: number): Timestamp {
    return new Timestamp(Math.floor(ms / 1000), Math.floor((ms % 1000) * 1e6));
  }

  static fromDate(date: Date): Timestamp {
    return Timestamp.fromMillis(date.getTime());
  }

  toMillis(): number {
    return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6);
  }

  toDate(): Date {
    return new Date(this.toMillis());
  }

  isEqual(other: Timestamp): boolean {
    return this.seconds === other.seconds && this.nanoseconds === other.nanoseconds;
  }

  toJSON(): number {
    return this.toMillis();
  }
}

/** Field sentinels (serverTimestamp, deleteField, increment, arrayUnion, arrayRemove). */
class FieldSentinel {
  constructor(public readonly op: string, public readonly payload: Record<string, unknown> = {}) {}
}

export const serverTimestamp = () => new FieldSentinel("serverTimestamp");
export const deleteField = () => new FieldSentinel("delete");
export const increment = (value: number) => new FieldSentinel("increment", { value });
export const arrayUnion = (...values: unknown[]) => new FieldSentinel("arrayUnion", { values });
export const arrayRemove = (...values: unknown[]) => new FieldSentinel("arrayRemove", { values });

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;

/** Converts app values to the JSON the backend expects. */
const toWire = (value: any): any => {
  if (value instanceof FieldSentinel) return { __op: value.op, ...value.payload };
  if (value instanceof Timestamp) return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (Array.isArray(value)) return value.map(toWire);
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      if (value[key] !== undefined) out[key] = toWire(value[key]);
    }
    return out;
  }
  return value;
};

// --- references ------------------------------------------------------------

const splitSegments = (path: string) => path.split("/").filter(Boolean);
const AUTO_ID_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const autoId = () => {
  let id = "";
  for (let i = 0; i < 20; i++) id += AUTO_ID_CHARS.charAt(Math.floor(Math.random() * AUTO_ID_CHARS.length));
  return id;
};

export class DocumentReference {
  readonly type = "document" as const;
  readonly path: string;
  constructor(path: string) {
    this.path = splitSegments(path).join("/");
  }
  get id(): string {
    return this.path.split("/").pop() ?? "";
  }
  get parent(): CollectionReference {
    return new CollectionReference(this.path.split("/").slice(0, -1).join("/"));
  }
  get firestore(): Firestore {
    return { type: "firestore" };
  }
}

export class CollectionReference {
  readonly type = "collection" as const;
  readonly path: string;
  constructor(path: string) {
    this.path = splitSegments(path).join("/");
  }
  get id(): string {
    return this.path.split("/").pop() ?? "";
  }
  get parent(): DocumentReference | null {
    const segs = this.path.split("/");
    return segs.length > 1 ? new DocumentReference(segs.slice(0, -1).join("/")) : null;
  }
  get firestore(): Firestore {
    return { type: "firestore" };
  }
}

export class Query {
  constructor(public readonly collection: CollectionReference, public readonly constraints: QueryConstraint[]) {}
}

type Target = Firestore | DocumentReference | CollectionReference | Query | string | undefined | null;

const joinUnder = (parent: Target, segments: string[]): string => {
  const parts = segments.flatMap((s) => splitSegments(String(s)));
  if (parent instanceof DocumentReference || parent instanceof CollectionReference) {
    return [parent.path, ...parts].join("/");
  }
  return parts.join("/");
};

export function getFirestore(_app?: unknown): Firestore {
  return { type: "firestore" };
}

export function collection(parent: Target, ...segments: string[]): CollectionReference {
  return new CollectionReference(joinUnder(parent, segments));
}

export function doc(parent: Target, ...segments: string[]): DocumentReference {
  if (parent instanceof CollectionReference && segments.length === 0) {
    return new DocumentReference(`${parent.path}/${autoId()}`);
  }
  return new DocumentReference(joinUnder(parent, segments));
}

export const where = (field: string, op: string, value: unknown): QueryConstraint => ({
  kind: "where",
  field,
  op,
  value,
});

export const orderBy = (field: string, direction: "asc" | "desc" = "asc"): QueryConstraint => ({
  kind: "orderBy",
  field,
  direction,
});

export const limit = (count: number): QueryConstraint => ({ kind: "limit", count });

/**
 * Cursor after a document. Only the first orderBy field is used: it becomes a range condition
 * (`<` for desc, `>` for asc). Pages are exact only when the order field is unique: documents with
 * the same value as the cursor are skipped.
 */
export const startAfter = (snapshot: { get(field: string): unknown }): QueryConstraint => ({
  kind: "startAfter",
  snapshot,
});

export function query(source: CollectionReference | Query, ...constraints: QueryConstraint[]): Query {
  if (source instanceof Query) {
    return new Query(source.collection, [...source.constraints, ...constraints]);
  }
  return new Query(source, constraints);
}

// --- snapshots -------------------------------------------------------------

export class DocumentSnapshot<T = DocumentData> {
  constructor(
    public readonly ref: DocumentReference,
    private readonly raw: { exists: boolean; data?: T; version?: number }
  ) {}
  get id(): string {
    return this.ref.id;
  }
  exists(): this is QueryDocumentSnapshot<T> {
    return this.raw.exists;
  }
  data(): T | undefined {
    return this.raw.exists ? this.raw.data : undefined;
  }
  get(field: string): unknown {
    // Dotted paths (e.g. "a.b") read nested fields, as in the Firebase SDK.
    return field.split(".").reduce<unknown>((acc, key) => {
      if (acc && typeof acc === "object") return (acc as Record<string, unknown>)[key];
      return undefined;
    }, this.data());
  }
}

export class QueryDocumentSnapshot<T = DocumentData> extends DocumentSnapshot<T> {
  data(): T {
    return super.data() as T;
  }
}

export class QuerySnapshot<T = DocumentData> {
  constructor(public readonly docs: QueryDocumentSnapshot<T>[]) {}
  get empty(): boolean {
    return this.docs.length === 0;
  }
  get size(): number {
    return this.docs.length;
  }
  forEach(callback: (doc: QueryDocumentSnapshot<T>) => void): void {
    this.docs.forEach(callback);
  }
}

// --- reads -----------------------------------------------------------------

interface RawDoc {
  id: string;
  path: string;
  data: DocumentData;
  version: number;
}

const readDoc = async (ref: DocumentReference): Promise<{ exists: boolean; data?: DocumentData; version: number }> => {
  const res = await backendRequest<{ exists: boolean; doc?: RawDoc }>("GET", "/db/doc", {
    query: { path: ref.path },
  });
  return { exists: res.exists, data: res.doc?.data, version: res.doc?.version ?? 0 };
};

export async function getDoc<T = DocumentData>(ref: DocumentReference): Promise<DocumentSnapshot<T>> {
  const raw = await readDoc(ref);
  return new DocumentSnapshot<T>(ref, raw as { exists: boolean; data?: T; version: number });
}

export async function getDocs<T = DocumentData>(source: CollectionReference | Query): Promise<QuerySnapshot<T>> {
  const q = source instanceof Query ? source : new Query(source, []);
  const body: Record<string, unknown> = { collection: q.collection.path, where: [], orderBy: [] };
  const primaryOrder = q.constraints.find((c): c is OrderByConstraint => c.kind === "orderBy");
  for (const c of q.constraints) {
    if (c.kind === "where") {
      (body.where as unknown[]).push({ field: c.field, op: c.op, value: toWire(c.value) });
    } else if (c.kind === "orderBy") {
      (body.orderBy as unknown[]).push({ field: c.field, direction: c.direction });
    } else if (c.kind === "startAfter") {
      if (!primaryOrder) {
        throw new Error("startAfter() requires an orderBy() constraint");
      }
      const cursor = c.snapshot.get(primaryOrder.field);
      (body.where as unknown[]).push({
        field: primaryOrder.field,
        op: primaryOrder.direction === "desc" ? "<" : ">",
        value: toWire(cursor),
      });
    } else {
      body.limit = c.count;
    }
  }
  const res = await backendRequest<{ docs: RawDoc[] }>("POST", "/db/query", { body });
  const docs = res.docs.map(
    (d) => new QueryDocumentSnapshot<T>(new DocumentReference(d.path), { exists: true, data: d.data as T, version: d.version })
  );
  return new QuerySnapshot<T>(docs);
}

// --- writes ----------------------------------------------------------------

export async function setDoc<T = DocumentData>(ref: DocumentReference, data: T, options?: SetOptions): Promise<void> {
  await backendRequest("PUT", `/db/doc`, {
    query: { path: ref.path },
    body: { data: toWire(data), merge: !!options?.merge },
  });
}

/** updateDoc(ref, { field: value, "nested.field": value }) or updateDoc(ref, field, value, ...). */
export async function updateDoc(ref: DocumentReference, dataOrField: any, ...moreFieldValues: unknown[]): Promise<void> {
  let data: Record<string, unknown>;
  if (typeof dataOrField === "string") {
    // Varargs form: field, value, field, value, ...
    data = { [dataOrField]: moreFieldValues[0] };
    for (let i = 1; i + 1 < moreFieldValues.length; i += 2) {
      data[String(moreFieldValues[i])] = moreFieldValues[i + 1];
    }
  } else {
    data = dataOrField;
  }
  await backendRequest("PATCH", `/db/doc`, { query: { path: ref.path }, body: { data: toWire(data) } });
}

export async function deleteDoc(ref: DocumentReference): Promise<void> {
  await backendRequest("DELETE", `/db/doc`, { query: { path: ref.path } });
}

export async function addDoc<T = DocumentData>(parent: CollectionReference, data: T): Promise<DocumentReference> {
  const res = await backendRequest<{ path: string }>("POST", `/db/doc`, {
    query: { collection: parent.path },
    body: { data: toWire(data) },
  });
  return new DocumentReference(res.path);
}

// --- batches and transactions ----------------------------------------------

type WriteOp = {
  type: "set" | "update" | "delete";
  path: string;
  data?: unknown;
  merge?: boolean;
  precondition?: { version: number };
};

const commitOps = (ops: WriteOp[]) => backendRequest("POST", "/db/batch", { body: { writes: ops } });

export class WriteBatch {
  private ops: WriteOp[] = [];
  set<T = DocumentData>(ref: DocumentReference, data: T, options?: SetOptions): WriteBatch {
    this.ops.push({ type: "set", path: ref.path, data: toWire(data), merge: !!options?.merge });
    return this;
  }
  update(ref: DocumentReference, data: Record<string, unknown>): WriteBatch {
    this.ops.push({ type: "update", path: ref.path, data: toWire(data) });
    return this;
  }
  delete(ref: DocumentReference): WriteBatch {
    this.ops.push({ type: "delete", path: ref.path });
    return this;
  }
  async commit(): Promise<void> {
    if (this.ops.length === 0) return;
    await commitOps(this.ops);
    this.ops = [];
  }
}

export function writeBatch(_db?: Firestore): WriteBatch {
  return new WriteBatch();
}

export class Transaction {
  private readonly versions = new Map<string, number>();
  private readonly writes: WriteOp[] = [];

  async get<T = DocumentData>(ref: DocumentReference): Promise<DocumentSnapshot<T>> {
    const raw = await readDoc(ref);
    this.versions.set(ref.path, raw.version);
    return new DocumentSnapshot<T>(ref, raw as { exists: boolean; data?: T; version: number });
  }

  private precondition(path: string) {
    return this.versions.has(path) ? { version: this.versions.get(path) as number } : undefined;
  }

  set<T = DocumentData>(ref: DocumentReference, data: T, options?: SetOptions): Transaction {
    this.writes.push({
      type: "set",
      path: ref.path,
      data: toWire(data),
      merge: !!options?.merge,
      precondition: this.precondition(ref.path),
    });
    return this;
  }

  update(ref: DocumentReference, data: Record<string, unknown>): Transaction {
    this.writes.push({ type: "update", path: ref.path, data: toWire(data), precondition: this.precondition(ref.path) });
    return this;
  }

  delete(ref: DocumentReference): Transaction {
    this.writes.push({ type: "delete", path: ref.path, precondition: this.precondition(ref.path) });
    return this;
  }

  /** @internal */
  pendingWrites(): WriteOp[] {
    return this.writes;
  }
}

const MAX_TRANSACTION_ATTEMPTS = 5;

export async function runTransaction<T>(_db: Firestore, updateFunction: (tx: Transaction) => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < MAX_TRANSACTION_ATTEMPTS; attempt++) {
    const tx = new Transaction();
    const result = await updateFunction(tx);
    const writes = tx.pendingWrites();
    if (writes.length === 0) return result;
    try {
      await commitOps(writes);
      return result;
    } catch (error) {
      if (error instanceof BackendError && error.code === "FAILED_PRECONDITION") continue;
      throw error;
    }
  }
  throw new BackendError("ABORTED", "Transaction failed: documents kept changing", 409);
}

// --- realtime --------------------------------------------------------------

/** onSnapshot for a document or a query. Returns the unsubscribe function. */
export function onSnapshot<T = DocumentData>(
  target: DocumentReference,
  onNext: (snapshot: DocumentSnapshot<T>) => void,
  onError?: (error: unknown) => void
): () => void;
export function onSnapshot<T = DocumentData>(
  target: CollectionReference | Query,
  onNext: (snapshot: QuerySnapshot<T>) => void,
  onError?: (error: unknown) => void
): () => void;
export function onSnapshot<T = DocumentData>(
  target: DocumentReference | CollectionReference | Query,
  onNext: (snapshot: any) => void,
  onError?: (error: unknown) => void
): () => void {
  const isDocument = target instanceof DocumentReference;
  const streamPath = isDocument ? target.path : target instanceof Query ? target.collection.path : target.path;

  let active = true;

  const refresh = async () => {
    try {
      const snapshot = isDocument ? await getDoc<T>(target) : await getDocs<T>(target as CollectionReference | Query);
      if (active) onNext(snapshot);
    } catch (error) {
      if (active) onError?.(error);
    }
  };

  // A document listener reacts to its own document; a collection or query listener reacts to direct children.
  const isRelevant = (eventPath: string) =>
    isDocument ? eventPath === streamPath : parentPath(eventPath) === streamPath;

  void refresh();
  const unsubscribe = documentChanges.subscribe({
    onEvent: (event) => {
      if (active && isRelevant(event.path)) void refresh();
    },
    onReconnect: () => {
      if (active) void refresh();
    },
    onError: (error) => {
      if (active) onError?.(error);
    },
  });

  return () => {
    active = false;
    unsubscribe();
  };
}

const parentPath = (path: string): string => {
  const index = path.lastIndexOf("/");
  return index < 0 ? "" : path.slice(0, index);
};

export { BackendError };
