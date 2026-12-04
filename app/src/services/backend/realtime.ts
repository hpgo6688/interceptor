import { openEventStream } from "./http";

/** Change notification from the document stream (/api/db/stream). */
export interface DocumentChangeEvent {
  type: "upsert" | "delete";
  path: string;
  version: number;
}

/** Change notification from the node stream (/api/rtdb/stream). */
export interface NodeChangeEvent {
  path: string;
}

export interface StreamListener<E> {
  onEvent: (event: E) => void;
  /** Called after the connection is (re)established, so the listener can re-read what it may have missed. */
  onReconnect: () => void;
  onError?: (error: unknown) => void;
}

/**
 * One Server-Sent Events connection shared by all listeners of a channel.
 *
 * Browsers allow only six HTTP/1.1 connections per host. Opening one connection per listener
 * blocks every other request once six listeners exist, so listeners share this connection.
 * Each listener filters the events it receives and re-reads its own data.
 */
export class SharedEventStream<E> {
  private readonly listeners = new Set<StreamListener<E>>();
  private stop: (() => void) | null = null;
  private hasConnected = false;

  constructor(private readonly endpoint: string) {}

  subscribe(listener: StreamListener<E>): () => void {
    this.listeners.add(listener);
    if (!this.stop) this.open();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.close();
    };
  }

  /** Reconnects with the current auth token. Call after sign-in or sign-out. */
  reset(): void {
    if (!this.stop) return;
    this.close();
    this.open();
  }

  private open(): void {
    this.stop = openEventStream(this.endpoint, {}, {
      onMessage: (data) => {
        let event: E;
        try {
          event = JSON.parse(data) as E;
        } catch {
          return;
        }
        for (const listener of [...this.listeners]) listener.onEvent(event);
      },
      onOpen: () => {
        // The first connection is covered by the listeners' initial reads. Later connections may have missed changes.
        if (this.hasConnected) {
          for (const listener of [...this.listeners]) listener.onReconnect();
        }
        this.hasConnected = true;
      },
      onError: (error) => {
        for (const listener of [...this.listeners]) listener.onError?.(error);
      },
    });
  }

  private close(): void {
    this.stop?.();
    this.stop = null;
  }
}

export const documentChanges = new SharedEventStream<DocumentChangeEvent>("/db/stream");
export const nodeChanges = new SharedEventStream<NodeChangeEvent>("/rtdb/stream");

/** Reopens the shared connections so they use the current sign-in token. */
export const resetRealtimeConnections = (): void => {
  documentChanges.reset();
  nodeChanges.reset();
};
