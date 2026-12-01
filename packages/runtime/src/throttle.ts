import type { HostTimers } from "@toolery/protocol";

/**
 * Rate limiter for messages to a view, driven by the host's timers.
 *
 * `request(false)` sends at once if nothing was sent during the last
 * `intervalMs`; otherwise it arranges one send at the end of the interval,
 * and further requests until then are folded into it (the send callback reads
 * the latest state, so only the last version goes out). `request(true)` sends
 * at once and drops any pending timer.
 */
export class Throttle {
  private timer: number | null = null;
  private last = Number.NEGATIVE_INFINITY;

  private readonly timers: HostTimers;
  private readonly intervalMs: number;
  private readonly send: () => void;

  constructor(timers: HostTimers, intervalMs: number, send: () => void) {
    this.timers = timers;
    this.intervalMs = intervalMs;
    this.send = send;
  }

  request(urgent: boolean): void {
    if (urgent || this.intervalMs <= 0) {
      this.flush();
      return;
    }
    if (this.timer !== null) return;
    const wait = this.last + this.intervalMs - this.timers.now();
    if (wait <= 0) {
      this.flush();
      return;
    }
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      this.flush();
    }, wait);
  }

  /** Drops a pending send. */
  cancel(): void {
    if (this.timer !== null) {
      this.timers.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private flush(): void {
    this.cancel();
    this.last = this.timers.now();
    this.send();
  }
}
