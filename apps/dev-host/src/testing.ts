/**
 * Helpers for tests of tools and hosts: a view channel that records what
 * the runtime sends and plays the view's side of the protocol.
 */

import type { ActionName, Json, JsonObject, RuntimeToViewMessage, ViewSnapshot, ViewToRuntimeMessage } from "@toolery/protocol";
import { BufferedChannel } from "./channel.ts";
import type { PageActions } from "./host.ts";

type ResultMessage = Extract<RuntimeToViewMessage, { type: "result" }>;

export class RecordingChannel extends BufferedChannel {
  readonly messages: RuntimeToViewMessage[] = [];
  private readonly waiters = new Set<() => void>();
  private counter = 0;

  constructor() {
    super((message) => {
      this.messages.push(structuredClone(message));
      for (const waiter of [...this.waiters]) waiter();
    });
  }

  /** Sends a message as the view would. */
  send(message: ViewToRuntimeMessage): void {
    this.deliver(message);
  }

  ready(): this {
    this.send({ type: "ready" });
    return this;
  }

  snapshots(): ViewSnapshot[] {
    return this.messages.flatMap((m) => (m.type === "snapshot" ? [m.snapshot] : []));
  }

  lastSnapshot(): ViewSnapshot | undefined {
    const all = this.snapshots();
    return all[all.length - 1];
  }

  /** Resolves when `predicate` holds for the recorded messages; rejects after `timeoutMs`. */
  waitFor(predicate: (messages: RuntimeToViewMessage[]) => boolean, timeoutMs = 5000): Promise<void> {
    if (predicate(this.messages)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const check = (): void => {
        if (!predicate(this.messages)) return;
        this.waiters.delete(check);
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.waiters.delete(check);
        reject(new Error(`waitFor timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      this.waiters.add(check);
    });
  }

  private async request(build: (requestId: string) => ViewToRuntimeMessage): Promise<{ result: ResultMessage; progress: JsonObject[] }> {
    const requestId = `t${++this.counter}`;
    this.send(build(requestId));
    const isMine = (m: RuntimeToViewMessage): m is ResultMessage => m.type === "result" && m.requestId === requestId;
    await this.waitFor((messages) => messages.some(isMine));
    const result = this.messages.find(isMine)!;
    const progress = this.messages.flatMap((m) => (m.type === "progress" && m.requestId === requestId ? [m.partial] : []));
    return { result, progress };
  }

  /** Emits an event and waits for its result. */
  emit(event: string, payload: JsonObject = {}): Promise<{ result: ResultMessage; progress: JsonObject[] }> {
    return this.request((requestId) => ({ type: "emit", requestId, event, payload }));
  }

  act(action: ActionName, payload: JsonObject = {}): Promise<{ result: ResultMessage; progress: JsonObject[] }> {
    return this.request((requestId) => ({ type: "action", requestId, action, payload }));
  }
}

/** A page that performs every action by recording it. */
export class RecordingPage implements PageActions {
  readonly actions: { action: ActionName; payload: JsonObject; runId: string; toolId: string }[] = [];

  async perform(action: ActionName, payload: JsonObject, context: { runId: string; toolId: string }): Promise<Json> {
    this.actions.push({ action, payload: structuredClone(payload), ...context });
    return null;
  }
}
