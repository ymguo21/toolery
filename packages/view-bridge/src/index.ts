/**
 * The view side of the view protocol. A view page calls `connect()` once and
 * uses the returned object to receive snapshots and send requests.
 *
 * Two transports are detected automatically:
 *   - WKWebView: `window.webkit.messageHandlers.toolery.postMessage(message)`,
 *     and the host calls `window.__tooleryReceive(message)`.
 *   - iframe (development host): `window.parent.postMessage`, and messages
 *     arrive as `message` events from the parent.
 *
 * Tests can pass their own transport.
 */

import {
  TooleryError,
  type ActionName,
  type EmitOptions,
  type Json,
  type JsonObject,
  type RuntimeToViewMessage,
  type TooleryView,
  type ViewCommand,
  type ViewSnapshot,
  type ViewToRuntimeMessage,
} from "@toolery/protocol";

export interface ViewTransport {
  send(message: ViewToRuntimeMessage): void;
  /** Registers the receiver for messages from the runtime. Called once. */
  listen(receiver: (message: RuntimeToViewMessage) => void): void;
}

/** Marks messages in the iframe transport so unrelated `postMessage` traffic is ignored. */
export const FRAME_CHANNEL = "toolery-view";

interface Pending {
  resolve(value: Json): void;
  reject(error: TooleryError): void;
  onProgress?: (partial: JsonObject) => void;
}

export function detectTransport(): ViewTransport {
  const w = globalThis as any;
  const handler = w.webkit?.messageHandlers?.toolery;
  if (handler) {
    return {
      send: (message) => handler.postMessage(message),
      listen: (receiver) => {
        w.__tooleryReceive = (message: RuntimeToViewMessage | string) => {
          receiver(typeof message === "string" ? (JSON.parse(message) as RuntimeToViewMessage) : message);
        };
      },
    };
  }
  if (w.parent && w.parent !== w && typeof w.parent.postMessage === "function") {
    return {
      send: (message) => w.parent.postMessage({ channel: FRAME_CHANNEL, message }, "*"),
      listen: (receiver) => {
        w.addEventListener("message", (event: any) => {
          if (event.source !== w.parent) return;
          const data = event.data;
          if (data && data.channel === FRAME_CHANNEL && data.message) receiver(data.message as RuntimeToViewMessage);
        });
      },
    };
  }
  throw new Error("toolery view-bridge: no host found (neither a web view message handler nor a parent frame)");
}

export function connect(transport: ViewTransport = detectTransport()): TooleryView {
  let snapshot: ViewSnapshot | null = null;
  const listeners = new Set<(snapshot: ViewSnapshot) => void>();
  const pending = new Map<string, Pending>();
  const commandHandlers = new Set<(id: string) => void>();
  let lastCommands: string | null = null;
  let counter = 0;
  const nextId = (): string => `v${++counter}`;

  transport.listen((message) => {
    switch (message.type) {
      case "snapshot": {
        snapshot = message.snapshot;
        for (const listener of [...listeners]) listener(message.snapshot);
        break;
      }
      case "progress": {
        pending.get(message.requestId)?.onProgress?.(message.partial);
        break;
      }
      case "result": {
        const entry = pending.get(message.requestId);
        if (!entry) break;
        pending.delete(message.requestId);
        if (message.ok) entry.resolve(message.value);
        else entry.reject(new TooleryError(message.error));
        break;
      }
      case "command": {
        for (const handler of [...commandHandlers]) handler(message.id);
        break;
      }
    }
  });

  const request = (build: (requestId: string) => ViewToRuntimeMessage, onProgress?: Pending["onProgress"]): Promise<Json> =>
    new Promise<Json>((resolve, reject) => {
      const requestId = nextId();
      pending.set(requestId, { resolve, reject, onProgress });
      transport.send(build(requestId));
    });

  const view: TooleryView = {
    get snapshot() {
      return snapshot;
    },
    subscribe(listener) {
      listeners.add(listener);
      if (snapshot) listener(snapshot);
      return () => listeners.delete(listener);
    },
    emit<T extends Json = Json>(event: string, payload: JsonObject = {}, options: EmitOptions = {}): Promise<T> {
      return request((requestId) => ({ type: "emit", requestId, event, payload }), options.onProgress) as Promise<T>;
    },
    act(action: ActionName, payload: JsonObject = {}) {
      return request((requestId) => ({ type: "action", requestId, action, payload }));
    },
    rerun(change) {
      transport.send({ type: "rerun", ...change });
    },
    cancel() {
      transport.send({ type: "cancel" });
    },
    followUp(instruction) {
      transport.send({ type: "follow-up", instruction });
    },
    setCommands(commands: ViewCommand[], options: { params?: string[] } = {}) {
      const message: ViewToRuntimeMessage = { type: "commands", commands, params: options.params ?? [] };
      const serialized = JSON.stringify(message);
      if (serialized === lastCommands) return;
      lastCommands = serialized;
      // Sends the serialised copy's content, so later changes to the caller's objects cannot leak into it.
      transport.send(JSON.parse(serialized) as ViewToRuntimeMessage);
    },
    onCommand(handler) {
      commandHandlers.add(handler);
      return () => commandHandlers.delete(handler);
    },
    async imageUrl(image, options = {}) {
      const value = (await request((requestId) => ({ type: "image", requestId, image, maxEdge: options.maxEdge }))) as {
        url: string;
      };
      return value.url;
    },
    resize(height) {
      transport.send({ type: "resize", height: Math.ceil(height) });
    },
    autoResize(element) {
      const w = globalThis as any;
      // The default is the body, not the document element: the document element
      // is never shorter than the web view, so its height could grow the panel
      // but never shrink it.
      const body = w.document?.body;
      const target = (element as any) ?? body;
      if (!target || typeof w.ResizeObserver !== "function") return () => {};
      const measure = (): number => {
        if (target !== body) return target.scrollHeight ?? target.getBoundingClientRect().height;
        // The body's box plus its own margins. Not `scrollHeight`, which is the
        // viewport's for the body of a page in quirks mode.
        const style = typeof w.getComputedStyle === "function" ? w.getComputedStyle(body) : null;
        const margins = style ? (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0) : 0;
        return body.getBoundingClientRect().height + margins;
      };
      let last = -1;
      const report = (): void => {
        const height = Math.ceil(measure());
        if (height !== last) {
          last = height;
          transport.send({ type: "resize", height });
        }
      };
      const observer = new w.ResizeObserver(report);
      observer.observe(target);
      report();
      return () => observer.disconnect();
    },
  };

  transport.send({ type: "ready" });
  return view;
}
