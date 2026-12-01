/**
 * Separating reasoning that a model writes inline, wrapped in tags such as
 * `<think>…</think>`, from the answer, while the text is still streaming.
 *
 * Only a block that opens the reply (after optional whitespace) counts. A tag
 * later in the answer is literal text: a model explaining HTML, or quoting a
 * tag, must not lose the rest of its answer. An opening tag that is never
 * closed turns everything after it into reasoning, which is what templates
 * that stop early or run out of tokens produce.
 *
 * The splitter never emits half of a tag as text, and it never holds text back
 * for longer than the longest tag needs: as soon as the start of the reply can
 * no longer be an opening tag, everything held is released as text, and inside
 * a block only a trailing piece that could begin the closing tag is held.
 */

export type SplitSegment = { type: "text" | "reasoning"; delta: string };

/** Tag names models are known to use for inline reasoning. */
export const DEFAULT_THINK_TAGS: readonly string[] = ["think", "thinking", "reasoning", "thought"];

/** Leading whitespace beyond this length means the reply is not starting with a tag. */
const MAX_LEADING_WHITESPACE = 256;

type Phase =
  /** Reading the start of the reply; nothing decided yet. */
  | "start"
  /** Inside the opening block. */
  | "inside"
  /** Just after the closing tag; whitespace before the answer is dropped. */
  | "after"
  /** Everything else is answer text, passed through unchanged. */
  | "text";

export class ThinkTagSplitter {
  private phase: Phase = "start";
  private held = "";
  private closeTag = "";
  /** Whitespace at the start of a reasoning block is dropped until the first other character. */
  private reasoningStarted = false;
  private readonly openTags: string[];

  constructor(tags: readonly string[] = DEFAULT_THINK_TAGS) {
    this.openTags = tags.map((tag) => `<${tag}>`);
  }

  /** True once the splitter passes all further text through unchanged. */
  get decided(): boolean {
    return this.phase === "text";
  }

  /** Feeds the next text delta and returns what can be emitted now. */
  push(delta: string): SplitSegment[] {
    const out: SplitSegment[] = [];
    this.consume(delta, out);
    return out;
  }

  /** Ends the stream: anything still held is released. */
  end(): SplitSegment[] {
    const out: SplitSegment[] = [];
    if (this.phase === "start") {
      emit(out, "text", this.held);
    } else if (this.phase === "inside") {
      this.emitReasoning(out, this.held);
    }
    this.held = "";
    this.phase = "text";
    return out;
  }

  /**
   * Stops looking for tags, e.g. because the provider delivers reasoning in a
   * separate field. Text held at the start is released as text. A block that
   * is already open is left to finish normally.
   */
  passthrough(): SplitSegment[] {
    const out: SplitSegment[] = [];
    if (this.phase === "start") {
      emit(out, "text", this.held);
      this.held = "";
      this.phase = "text";
    }
    return out;
  }

  private consume(input: string, out: SplitSegment[]): void {
    let rest = input;
    while (rest !== "") {
      switch (this.phase) {
        case "text":
          emit(out, "text", rest);
          return;
        case "start": {
          const buffer = this.held + rest;
          rest = "";
          const trimmed = buffer.replace(/^\s+/, "");
          const leading = buffer.length - trimmed.length;
          if (trimmed === "") {
            if (leading > MAX_LEADING_WHITESPACE) {
              this.phase = "text";
              this.held = "";
              emit(out, "text", buffer);
            } else {
              this.held = buffer;
            }
            break;
          }
          const full = this.openTags.find((tag) => trimmed.startsWith(tag));
          if (full) {
            this.phase = "inside";
            this.closeTag = `</${full.slice(1)}`;
            this.held = "";
            rest = trimmed.slice(full.length);
            break;
          }
          if (this.openTags.some((tag) => tag.startsWith(trimmed))) {
            this.held = buffer;
            break;
          }
          this.phase = "text";
          this.held = "";
          emit(out, "text", buffer);
          break;
        }
        case "inside": {
          const buffer = this.held + rest;
          rest = "";
          const close = buffer.indexOf(this.closeTag);
          if (close !== -1) {
            this.emitReasoning(out, buffer.slice(0, close));
            this.held = "";
            this.phase = "after";
            rest = buffer.slice(close + this.closeTag.length);
            break;
          }
          const keep = partialSuffixLength(buffer, this.closeTag);
          this.emitReasoning(out, buffer.slice(0, buffer.length - keep));
          this.held = buffer.slice(buffer.length - keep);
          break;
        }
        case "after": {
          const trimmed = rest.replace(/^\s+/, "");
          rest = "";
          if (trimmed !== "") {
            this.phase = "text";
            emit(out, "text", trimmed);
          }
          break;
        }
      }
    }
  }

  private emitReasoning(out: SplitSegment[], text: string): void {
    let value = text;
    if (!this.reasoningStarted) {
      value = value.replace(/^\s+/, "");
      if (value === "") return;
      this.reasoningStarted = true;
    }
    emit(out, "reasoning", value);
  }
}

function emit(out: SplitSegment[], type: SplitSegment["type"], delta: string): void {
  if (delta === "") return;
  const last = out[out.length - 1];
  if (last && last.type === type) last.delta += delta;
  else out.push({ type, delta });
}

/** Length of the longest proper prefix of `tag` that `text` ends with. */
function partialSuffixLength(text: string, tag: string): number {
  const max = Math.min(tag.length - 1, text.length);
  for (let length = max; length > 0; length--) {
    if (text.endsWith(tag.slice(0, length))) return length;
  }
  return 0;
}
