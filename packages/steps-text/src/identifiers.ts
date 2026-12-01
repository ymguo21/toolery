/**
 * Splitting a single code identifier into words before translation:
 * "maxRetryCount" → "max retry count", "parse_http_response" → "parse http response".
 */

import type { WordLookup } from "./join.ts";

const IDENTIFIER = /^_*[A-Za-z][A-Za-z0-9]*(?:_+[A-Za-z0-9]+)*_*$/;
const PIECE = /[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+|\d+/g;

/** Splits an identifier into its camel-case and snake-case pieces, keeping their case. */
export function identifierPieces(token: string): string[] {
  return token
    .split(/_+/)
    .filter((part) => part !== "")
    .flatMap((part) => part.match(PIECE) ?? []);
}

function isAcronym(piece: string): boolean {
  return piece.length >= 2 && piece === piece.toUpperCase() && /[A-Z]/.test(piece);
}

/**
 * Returns the words of `text` if it is one identifier worth splitting, or null.
 *
 * Only a single token with an underscore or a lower-to-upper case change is
 * split. Brand-like words with two pieces ("iPhone", "JavaScript", "macOS",
 * "GitHub") are left alone: a two-piece split needs an all-lower-case first
 * piece of two or more letters followed by a capitalised word ("maxRetry").
 * Capitalised pieces are lower-cased; acronyms keep their case.
 */
export function splitIdentifier(text: string, isKnownWord?: WordLookup): string | null {
  const token = text.trim();
  if (!IDENTIFIER.test(token)) return null;
  const hasUnderscore = /[A-Za-z0-9]_+[A-Za-z0-9]/.test(token);
  const hasCaseChange = /[a-z0-9][A-Z]/.test(token);
  if (!hasUnderscore && !hasCaseChange) return null;
  if (isKnownWord?.(token) === true) return null;
  const pieces = identifierPieces(token);
  if (pieces.length < 2) return null;
  if (!hasUnderscore) {
    const first = pieces[0] ?? "";
    if (first.length === 1) return null;
    if (pieces.length === 2) {
      const second = pieces[1] ?? "";
      if (first !== first.toLowerCase() || !/^[A-Z][a-z]+$/.test(second)) return null;
    }
  }
  return pieces.map((piece) => (isAcronym(piece) ? piece : piece.toLowerCase())).join(" ");
}
