import type { LocalizedString } from "@toolery/protocol";

/**
 * Picks the text for `locale` from a LocalizedString: the exact tag, then
 * shorter forms of it ("zh-Hans-CN" → "zh-Hans" → "zh"), compared without
 * regard to case; then "en"; then the first entry. An empty map gives "".
 */
export function localize(text: LocalizedString, locale: string): string {
  if (typeof text === "string") return text;
  const entries = Object.entries(text);
  const byTag = new Map<string, string>();
  for (const [tag, value] of entries) {
    const key = tag.toLowerCase();
    if (!byTag.has(key)) byTag.set(key, value);
  }
  const parts = locale.toLowerCase().split(/[-_]/).filter((part) => part !== "");
  for (let length = parts.length; length > 0; length--) {
    const found = byTag.get(parts.slice(0, length).join("-"));
    if (found !== undefined) return found;
  }
  return byTag.get("en") ?? entries[0]?.[1] ?? "";
}
