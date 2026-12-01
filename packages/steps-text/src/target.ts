/**
 * Language tags and the choice of the translation target.
 */

import type { UserLanguages } from "@toolery/protocol";

/** Parts of a BCP 47 tag that matter here. */
export interface TagParts {
  /** Lower case, e.g. "zh". Empty for an empty tag. */
  language: string;
  /** Title case, e.g. "Hant", when present. */
  script?: string;
  /** Upper case, e.g. "TW", when present. */
  region?: string;
}

/** Old or macro codes that name the same language as another code. */
const LANGUAGE_ALIASES: { [code: string]: string } = { iw: "he", in: "id", ji: "yi", nb: "no", nn: "no", tl: "fil", cmn: "zh" };

/** Splits a tag such as "zh_Hant_TW", "en-us" or "zh-CN" into its parts. Unknown subtags are ignored. */
export function parseTag(tag: string): TagParts {
  const parts = tag.trim().split(/[-_]/).filter((part) => part !== "");
  const language = (parts[0] ?? "").toLowerCase();
  const result: TagParts = { language };
  for (const part of parts.slice(1)) {
    if (/^[A-Za-z]{4}$/.test(part) && !result.script) result.script = part[0]?.toUpperCase() + part.slice(1).toLowerCase();
    else if (/^(?:[A-Za-z]{2}|\d{3})$/.test(part) && !result.region) result.region = part.toUpperCase();
  }
  return result;
}

/**
 * Normalises a tag's spelling: "zh_cn" → "zh-CN", "ZH-hant" → "zh-Hant".
 * Chinese without a script gets one from the region ("zh-TW" → "zh-Hant",
 * "zh" or "zh-CN" → "zh-Hans"), because the two scripts need different
 * translation targets.
 */
export function canonicalTag(tag: string): string {
  const parts = parseTag(tag);
  if (parts.language === "") return "";
  if (parts.language === "zh" || parts.language === "cmn") {
    const traditional = parts.script === "Hant" || (!parts.script && ["TW", "HK", "MO"].includes(parts.region ?? ""));
    return traditional ? "zh-Hant" : "zh-Hans";
  }
  return [parts.language, parts.script, parts.region].filter((part) => part).join("-");
}

/** The primary language subtag after aliases: "en-US" → "en", "nb" → "no", "zh-Hant" → "zh". */
export function primaryLanguage(tag: string): string {
  const language = parseTag(tag).language;
  return LANGUAGE_ALIASES[language] ?? language;
}

/**
 * Whether two tags name the same language for the purpose of choosing a
 * target. Only the primary subtag is compared, so "zh-Hans" and "zh-Hant" are
 * the same language: otherwise a Chinese reader would get simplified text
 * "translated" into traditional.
 */
export function sameLanguage(a: string, b: string): boolean {
  const pa = primaryLanguage(a);
  return pa !== "" && pa !== "und" && pa === primaryLanguage(b);
}

export type TargetReason = "explicit" | "primary" | "secondary";

export type TargetChoice = { target: string; reason: TargetReason };

function fallbackSecondary(primary: string): string {
  return primaryLanguage(primary) === "en" ? "zh-Hans" : "en";
}

/**
 * Chooses the target language. A target other than "auto" (or empty) is the
 * user's explicit choice and wins. Otherwise: an unknown source ("und") or a
 * source that is not the primary language goes to the primary language; a
 * source in the primary language goes to the secondary one. A missing
 * secondary language falls back to English, or to simplified Chinese for an
 * English primary.
 */
export function pickTargetLanguage(source: string, target: string, languages: UserLanguages): TargetChoice {
  const explicit = target.trim();
  if (explicit !== "" && explicit.toLowerCase() !== "auto") return { target: canonicalTag(explicit), reason: "explicit" };
  const primary = canonicalTag(languages.primary) || "en";
  const secondary = canonicalTag(languages.secondary) || fallbackSecondary(primary);
  if (source.trim() === "" || primaryLanguage(source) === "und") return { target: primary, reason: "primary" };
  if (sameLanguage(source, primary)) return { target: secondary, reason: "secondary" };
  return { target: primary, reason: "primary" };
}
