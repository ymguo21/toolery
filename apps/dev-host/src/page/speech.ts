/**
 * The `speak` action of the page, on the browser's speech synthesis. Kept
 * free of DOM types so the tests can run it under Node.
 */

interface Utterance {
  lang: string;
}

/** The part of `window` this needs. Both are missing in a browser without speech synthesis. */
export interface SpeechScope {
  speechSynthesis?: { cancel(): void; speak(utterance: Utterance): void };
  SpeechSynthesisUtterance?: new (text: string) => Utterance;
}

/**
 * Reads `text` in place of whatever is being read; empty text only stops.
 * Returns once reading was started or stopped. Does nothing without speech synthesis.
 */
export function speak(text: string, language?: string, scope: SpeechScope = globalThis as unknown as SpeechScope): void {
  const { speechSynthesis: synthesis, SpeechSynthesisUtterance: Utterance } = scope;
  if (!synthesis || !Utterance) return;
  synthesis.cancel();
  if (text.trim() === "") return;
  const utterance = new Utterance(text);
  if (language) utterance.lang = language;
  synthesis.speak(utterance);
}

/**
 * What the view of panel `panelId` asked to be read or stopped. Ignored unless
 * that is the open panel: a late request must not read or stop anything for the next one.
 */
export function speakForPanel(panelId: string | null, openPanelId: string | null, text: string, language?: string, scope?: SpeechScope): void {
  if (panelId === null || panelId !== openPanelId) return;
  speak(text, language, scope);
}

/** Stops reading, when a panel closes or another one takes its place. */
export function stopSpeaking(scope?: SpeechScope): void {
  speak("", undefined, scope);
}
