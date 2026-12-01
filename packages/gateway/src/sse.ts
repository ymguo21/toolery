/**
 * A server-sent events parser that accepts text cut at arbitrary points.
 *
 * It follows the WHATWG event-stream rules that matter for AI providers:
 * lines end in "\n", "\r\n" or a lone "\r" (and a "\r\n" pair may be split
 * across two chunks); lines starting with ":" are comments; several `data:`
 * lines in one event are joined with "\n"; one space after the colon is
 * removed; a blank line dispatches the event; a leading byte-order mark is
 * dropped. Sentinels such as OpenAI's "[DONE]" are ordinary data here; the
 * provider adapters interpret them.
 */

export interface SseEvent {
  /** The `event:` field, or "message" when the event did not name itself. */
  event: string;
  /** All `data:` lines joined with "\n". May be "" for a bare `data:` line. */
  data: string;
  /** The last `id:` field seen, if any. */
  id?: string;
  /**
   * Set on an event recovered by `end()` whose last line had no line ending:
   * the stream stopped in the middle of it and the data is probably cut short.
   */
  truncated?: boolean;
}

export class SseParser {
  private buffer = "";
  /** Index in `buffer` up to which no line ending exists. */
  private scanned = 0;
  private skipLeadingLf = false;
  private started = false;
  private dataLines: string[] = [];
  private eventName = "";
  private lastId: string | undefined;

  /** Feeds the next piece of body text and returns the events it completed. */
  feed(chunk: string): SseEvent[] {
    let text = chunk;
    if (text === "") return [];
    if (this.skipLeadingLf) {
      this.skipLeadingLf = false;
      if (text.charCodeAt(0) === 10) text = text.slice(1);
    }
    if (!this.started && text !== "") {
      this.started = true;
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    }
    if (text === "") return [];
    this.buffer += text;

    const out: SseEvent[] = [];
    const buffer = this.buffer;
    let lineStart = 0;
    for (let i = this.scanned; i < buffer.length; i++) {
      const code = buffer.charCodeAt(i);
      if (code !== 10 && code !== 13) continue;
      const line = buffer.slice(lineStart, i);
      if (code === 13) {
        if (i + 1 < buffer.length) {
          if (buffer.charCodeAt(i + 1) === 10) i++;
        } else {
          // The "\n" of a "\r\n" pair may be the first character of the next chunk.
          this.skipLeadingLf = true;
        }
      }
      lineStart = i + 1;
      this.processLine(line, out);
    }
    this.buffer = buffer.slice(lineStart);
    this.scanned = this.buffer.length;
    return out;
  }

  /**
   * Signals the end of the body. A last line without a line ending is still
   * processed, and an event that was never closed by a blank line is still
   * returned; it is marked `truncated` when its last line was cut.
   */
  end(): SseEvent[] {
    const out: SseEvent[] = [];
    let truncated = false;
    if (this.buffer !== "") {
      truncated = true;
      this.processLine(this.buffer, out);
      this.buffer = "";
      this.scanned = 0;
    }
    this.dispatch(out, truncated);
    return out;
  }

  private processLine(line: string, out: SseEvent[]): void {
    if (line === "") {
      this.dispatch(out, false);
      return;
    }
    if (line.charCodeAt(0) === 58 /* ":" */) return;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.charCodeAt(0) === 32) value = value.slice(1);
    switch (field) {
      case "data":
        this.dataLines.push(value);
        break;
      case "event":
        this.eventName = value;
        break;
      case "id":
        if (!value.includes("\u0000")) this.lastId = value;
        break;
      default:
        // "retry" and unknown fields carry nothing an AI response needs.
        break;
    }
  }

  private dispatch(out: SseEvent[], truncated: boolean): void {
    if (this.dataLines.length === 0) {
      this.eventName = "";
      return;
    }
    const event: SseEvent = { event: this.eventName || "message", data: this.dataLines.join("\n") };
    if (this.lastId !== undefined) event.id = this.lastId;
    if (truncated) event.truncated = true;
    out.push(event);
    this.dataLines = [];
    this.eventName = "";
  }
}
