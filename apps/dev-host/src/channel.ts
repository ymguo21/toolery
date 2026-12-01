/**
 * View channels on the Node side.
 */

import type { RuntimeToViewMessage, ViewChannel, ViewToRuntimeMessage } from "@toolery/protocol";

/**
 * A ViewChannel whose messages to the view go to `sink`. Messages from the
 * view are handed in with `deliver`; those that arrive before the runtime
 * registered its receiver are held and delivered in order when it does.
 */
export class BufferedChannel implements ViewChannel {
  /** What the panel reports to the runtime. The development server flips it with the "simulate native toolbar" switch. */
  nativeToolbar = false;
  private receiver: ((message: ViewToRuntimeMessage) => void) | null = null;
  private readonly held: ViewToRuntimeMessage[] = [];

  constructor(private readonly sink: (message: RuntimeToViewMessage) => void) {}

  post(message: RuntimeToViewMessage): void {
    this.sink(message);
  }

  onMessage(receiver: (message: ViewToRuntimeMessage) => void): void {
    this.receiver = receiver;
    while (this.held.length > 0 && this.receiver === receiver) receiver(this.held.shift()!);
  }

  /** A message from the view. Not validated here; the runtime does that. */
  deliver(message: ViewToRuntimeMessage): void {
    if (this.receiver) this.receiver(message);
    else this.held.push(message);
  }
}
