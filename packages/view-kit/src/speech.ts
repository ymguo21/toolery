/**
 * Reading aloud through the host's `speak` action: which part of a view is
 * being read, the small speaker button, and what to read.
 */

import type { TooleryView } from "@toolery/protocol";
import { SPEECH_BASE_MS, SPEECH_MS_PER_CHAR, SPEECH_MS_PER_WIDE_CHAR } from "./constants.ts";
import { t } from "./i18n.ts";
import { readableText } from "./revision.ts";
import { el, speakText } from "./ui.ts";

/** Characters read as a syllable or a word of their own: Chinese, Japanese, Korean, and digits. */
const WIDE_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Nd}\u3000-\u303f\uff00-\uffef]/gu;

/**
 * About how long reading `text` takes, in ms, on the long side. The host
 * answers `speak` when reading starts and does not say when it ends.
 */
export function speechDuration(text: string): number {
  const wide = text.match(WIDE_CHAR)?.length ?? 0;
  return SPEECH_BASE_MS + wide * SPEECH_MS_PER_WIDE_CHAR + (text.length - wide) * SPEECH_MS_PER_CHAR;
}

/**
 * Starts and stops reading for a view that has one or more things to read.
 * Each has an id; toggling the one being read stops it, toggling another one
 * reads that instead. The end of reading is estimated (`speechDuration`).
 */
export class SpeechControl {
  private current: { id: string; timer: ReturnType<typeof setTimeout> } | null = null;

  /** `onChange` is called when reading starts or ends, to redraw buttons and commands. */
  constructor(
    private readonly view: TooleryView,
    private readonly onChange: () => void,
  ) {}

  /** The id of what is being read, or null. */
  get speaking(): string | null {
    return this.current?.id ?? null;
  }

  toggle(id: string, text: string, language?: string | null): void {
    if (this.current?.id === id) return this.stop();
    if (!text.trim()) return;
    this.clear();
    const entry = { id, timer: setTimeout(() => this.end(entry), speechDuration(text)) };
    this.current = entry;
    void speakText(this.view, this.view.snapshot, text, language).then((ok) => {
      if (!ok) this.end(entry);
    });
    this.onChange();
  }

  stop(): void {
    if (!this.current) return;
    this.clear();
    void speakText(this.view, this.view.snapshot, "");
    this.onChange();
  }

  /** Drops the timer. The host stops reading by itself when the panel closes. */
  destroy(): void {
    this.clear();
  }

  private clear(): void {
    if (this.current) clearTimeout(this.current.timer);
    this.current = null;
  }

  private end(entry: { id: string }): void {
    if (this.current !== entry) return;
    this.clear();
    this.onChange();
  }
}

const SVG = "http://www.w3.org/2000/svg";

/**
 * A speaker with two waves, or crossed out for "stop reading", drawn in the
 * text colour. Built as elements: a view's policy allows no inline markup styles.
 */
function speakerIcon(crossedOut: boolean): SVGElement {
  const icon = document.createElementNS(SVG, "svg");
  for (const [name, value] of Object.entries({ viewBox: "0 0 16 16", width: "13", height: "13", "aria-hidden": "true" })) icon.setAttribute(name, value);
  const path = (attributes: { [name: string]: string }): void => {
    const element = document.createElementNS(SVG, "path");
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    icon.append(element);
  };
  // Crossed out, the speaker is an outline, so the stroke shows across it.
  path({ d: "M2 6.2h2.2L7.6 3.3v9.4L4.2 9.8H2z", fill: crossedOut ? "none" : "currentColor", stroke: "currentColor", "stroke-width": "1", "stroke-linejoin": "round" });
  path({ d: `M10 5.8a3.2 3.2 0 0 1 0 4.4M12 3.9a6 6 0 0 1 0 8.2${crossedOut ? "M1.8 1.8l12.4 12.4" : ""}`, fill: "none", stroke: "currentColor", "stroke-width": "1.2", "stroke-linecap": "round" });
  return icon;
}

/**
 * The small speaker button for a card header or a heading, an icon alone or,
 * with `label`, an icon and a word. Both of its states take up the same space,
 * so it keeps its width. Keep it current with `updateSpeakButton`.
 */
export function speakButton(className: string, onClick: () => void, options: { label?: boolean } = {}): HTMLButtonElement {
  const button = el("button", { class: `tb-card-btn tb-speak-btn ${className}`, attrs: { type: "button" } });
  const face = (name: string, crossedOut: boolean): HTMLElement => {
    const element = el("span", { class: `tb-speak-face ${name}`, attrs: options.label ? { "data-label": "" } : {} });
    element.append(speakerIcon(crossedOut));
    return element;
  };
  button.append(el("span", { class: "tb-speak-faces", attrs: { "aria-hidden": "true" } }, [face("tb-speak-go", false), face("tb-speak-stop", true)]));
  button.addEventListener("click", (event) => {
    event.preventDefault();
    onClick();
  });
  return button;
}

/** `enabled`: there is something to read. While it is being read the button stays usable, to stop it. */
export function updateSpeakButton(button: HTMLButtonElement, locale: string, state: { speaking: boolean; enabled: boolean }): void {
  const label = t(locale, state.speaking ? "stopSpeaking" : "speak");
  button.title = label;
  button.setAttribute("aria-label", label);
  // The words are attributes that the stylesheet draws: as text they would be part of the heading the button is in.
  button.querySelector(".tb-speak-go[data-label]")?.setAttribute("data-label", t(locale, "speak"));
  button.querySelector(".tb-speak-stop[data-label]")?.setAttribute("data-label", t(locale, "stopSpeakingShort"));
  button.classList.toggle("tb-speaking", state.speaking);
  button.disabled = !state.enabled && !state.speaking;
}

/**
 * The text the user selected inside `root`, trimmed; "" when there is none. A
 * text field keeps its selection to itself, so the one with the focus is asked first.
 */
export function selectedText(root: HTMLElement): string {
  const active = root.ownerDocument.activeElement;
  if (active && root.contains(active) && (active.tagName === "TEXTAREA" || active.tagName === "INPUT")) {
    // A control without text, such as a check box, has null for both.
    const { value, selectionStart, selectionEnd } = active as HTMLTextAreaElement | HTMLInputElement;
    const selected = value.slice(selectionStart ?? 0, selectionEnd ?? 0).trim();
    if (selected) return selected;
  }
  const selection = root.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || !selection.anchorNode || !root.contains(selection.anchorNode)) return "";
  return selection.toString().trim();
}

/** Rendered Markdown as text to read: as shown, without syntax, buttons or formulas, one line per block. */
export function renderedText(content: HTMLElement): string {
  return Array.from(content.children, (block) => readableText(block).trim())
    .filter(Boolean)
    .join("\n");
}

/** Letters and marks of the phonetic alphabet that ordinary words do not have. */
const IPA = /[\u0250-\u02ffæðœŋ]/;
/** Phonetic letters that words and formulas use too ("façade", "α/β"). */
const SHARED_IPA = /[θøçβχ]/;
/** A pronunciation: /…/ or […]. */
const SOUND = /\/([^/]+)\/|\[([^[\]]+)\]/g;
/** What may stand between a headword and its pronunciation: "(verb)", "UK", ":", "(". */
const AFTER_HEADWORD = /(?:[(（][^()（）]*[)）]|(?<=\s)(?:UK|US|BrE|AmE)\.?|[\s:：,，(（–—-])+$/;
/** What may stand beside pronunciations in a heading: "(noun)", "UK", ",". */
const BESIDE_SOUNDS = /^(?:[(（][^()（）]*[)）]|\b(?:UK|US|BrE|AmE)\b\.?|[\s,，;；])*$/;
/** Tone marks of pinyin, as combining characters. */
const TONE = /[\u0300\u0301\u0304\u030c]/;

/**
 * The headword of a dictionary-style heading, or null when the heading is not
 * one: "run /rʌn/" → "run", "你好 nǐ hǎo" → "你好". A pronunciation is phonetic
 * notation between slashes or brackets, or pinyin with tone marks after a
 * Chinese word.
 */
export function headwordOf(heading: string): string | null {
  const text = heading.normalize("NFC").replace(/\s+/g, " ").trim();
  const phonetic = /^([^/[\]]+)((?:\/[^/]+\/|\[[^[\]]+\]).*)$/.exec(text);
  if (phonetic) {
    const [, before = "", after = ""] = phonetic;
    const word = before.trim().replace(AFTER_HEADWORD, "");
    const sounds = Array.from(after.matchAll(SOUND), (match) => match[1] ?? match[2] ?? "");
    const spelled = sounds.some((sound) => IPA.test(sound));
    // A shared letter counts in a sound of more than itself that is set off from the word: not in "α/β/γ" or "[θ in radians]".
    const shared = /[\s(（]$/.test(before) && sounds.some((sound) => SHARED_IPA.test(sound) && /^\S{2,}$/.test(sound));
    // Some words need no special letter ("bed /bed/"): then only a single word counts, with nothing else in the heading.
    // Brackets are too common for that ("See [docs]").
    const plain = !/\s/.test(word) && /^\/[a-z.' ]+\//i.test(after) && BESIDE_SOUNDS.test(after.replace(SOUND, ""));
    if (word && (spelled || shared || plain)) return word;
  }
  const chinese = /^(\p{Script=Han}[\p{Script=Han}，、·…]*)\s*(.+)$/u.exec(text);
  if (chinese) {
    const sound = chinese[2]!.normalize("NFD");
    if (TONE.test(sound) && /^[a-z\u0300-\u036f\s'’·,，、;；/()（）[\]-]+$/i.test(sound)) return chinese[1]!;
  }
  return null;
}
