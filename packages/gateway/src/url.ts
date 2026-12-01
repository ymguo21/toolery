/**
 * Turning the base URL a user typed into the exact URL the gateway requests.
 *
 * Users paste every shape imaginable: a bare host, a host with or without a
 * version segment, a full endpoint copied from documentation, the "models"
 * listing URL, trailing slashes, stray spaces. The rules here accept all of
 * those and are deliberately free of side effects so they can be tested as a
 * table. There is no `URL` class in JavaScriptCore without a DOM, so the
 * parsing is done by hand on the narrow subset of URL syntax that matters.
 */

import { TooleryError, type ProviderKind } from "@toolery/protocol";

/** The parts of an absolute http(s) URL that the rules need. */
interface UrlParts {
  scheme: string;
  /** Host with optional port and user info, exactly as typed. */
  authority: string;
  /** Path without a trailing slash; "" for the root. */
  path: string;
  /** Query string without the leading "?"; "" when absent. */
  query: string;
  /** True when the input ended in "#": the user asked for the URL to be used as typed. */
  verbatim: boolean;
}

const URL_PATTERN = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]+)([^?#]*)(?:\?([^#]*))?(#.*)?$/i;
const LOCAL_HOST = /^(localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\]|[^/:]+\.local)(?::\d+)?$/i;
/** Optional user info, then a host name or bracketed IPv6 address, then an optional port. */
const AUTHORITY = /^(?:[^@]+@)?(?:\[[0-9a-f:.]+\]|[a-z0-9_~%-]+(?:\.[a-z0-9_~%-]+)*\.?)(?::\d{1,5})?$/i;
/** A path segment that names an API version: v1, v2beta, v1alpha1, v4 … */
const VERSION_SEGMENT = /^v\d+[a-z0-9]*$/i;

/**
 * Parses a user-typed base URL. Whitespace anywhere is removed (a URL cannot
 * contain it, so it can only be a paste accident); a missing scheme becomes
 * `https://`, or `http://` for local hosts such as `localhost:11434`.
 * Repeated slashes in the path collapse to one.
 *
 * Throws TooleryError "not_configured" when nothing usable is left.
 */
function parseBaseUrl(input: string, providerId: string): UrlParts {
  let text = input.replace(/\s+/g, "");
  if (text === "") {
    throw notConfigured(providerId, "has no base URL");
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    const host = text.split(/[/?#]/, 1)[0] ?? "";
    text = (LOCAL_HOST.test(host) ? "http://" : "https://") + text;
  }
  const match = URL_PATTERN.exec(text);
  if (!match) {
    throw notConfigured(providerId, "has a base URL that is not a valid web address");
  }
  const scheme = (match[1] ?? "").toLowerCase();
  if (scheme !== "http" && scheme !== "https") {
    throw notConfigured(providerId, "has a base URL that does not start with http:// or https://");
  }
  if (!AUTHORITY.test(match[2] ?? "")) {
    throw notConfigured(providerId, "has a base URL without a valid host name");
  }
  const rawPath = (match[3] ?? "").replace(/\/{2,}/g, "/").replace(/\/+$/, "");
  return {
    scheme,
    authority: match[2] ?? "",
    path: rawPath,
    query: match[4] ?? "",
    verbatim: (match[5] ?? "") === "#",
  };
}

function notConfigured(providerId: string, what: string): TooleryError {
  return new TooleryError({
    code: "not_configured",
    message: `Provider "${providerId}" ${what}`,
    provider: providerId,
    retryable: false,
  });
}

function hasVersionSegment(path: string): boolean {
  return path.split("/").some((segment) => VERSION_SEGMENT.test(segment));
}

function build(parts: UrlParts, path: string, query: string = parts.query): string {
  return `${parts.scheme}://${parts.authority}${path}${query ? `?${query}` : ""}`;
}

/**
 * The origin (`scheme://host[:port]`) of a base URL after the same clean-up
 * the gateway applies. Hosts compare request URLs against this before they
 * attach credentials, so both sides must agree on it.
 */
export function providerOrigin(baseUrl: string, providerId = "provider"): string {
  const parts = parseBaseUrl(baseUrl, providerId);
  return `${parts.scheme}://${parts.authority.toLowerCase()}`;
}

/**
 * The complete URL for one streaming call.
 *
 * openai-compatible (chat completions):
 *   - a path ending in `/chat/completions` is used as is;
 *   - a path ending in `/responses`, `/completions` or `/models` (pasted from
 *     another endpoint) has that last part replaced by `/chat/completions`;
 *   - a path that contains a version segment anywhere (`/v1`, `/api/paas/v4`,
 *     `/v1beta/openai`, `/v1/<account>/<gateway>/openai`) gets `/chat/completions`;
 *   - any other path, including none, gets `/v1/chat/completions`.
 *
 * anthropic (messages): the same idea with `/messages` and `/v1/messages`.
 *
 * gemini (streamGenerateContent):
 *   - a path that already names `:generateContent` or `:streamGenerateContent`
 *     is kept, with the method switched to streaming;
 *   - otherwise a trailing `/models` or `/models/<name>` is dropped, `/v1beta`
 *     is added when no version segment is present, and
 *     `/models/<model>:streamGenerateContent` is appended;
 *   - `alt=sse` is always set so the body is server-sent events.
 *
 * Every kind: a base URL ending in `#` is used exactly as typed (minus the `#`),
 * except that Gemini still gets `alt=sse`. The query string is kept.
 */
export function resolveEndpoint(kind: ProviderKind, baseUrl: string, model: string, providerId = "provider"): string {
  const parts = parseBaseUrl(baseUrl, providerId);
  switch (kind) {
    case "openai-compatible":
      return resolveSimple(parts, "/chat/completions", /\/(?:chat\/completions|responses|completions|models)$/i);
    case "anthropic":
      return resolveSimple(parts, "/messages", /\/(?:messages|models|complete)$/i);
    case "gemini":
      return resolveGemini(parts, model);
  }
}

function resolveSimple(parts: UrlParts, endpoint: string, replaceable: RegExp): string {
  if (parts.verbatim) return build(parts, parts.path);
  const lowerPath = parts.path.toLowerCase();
  if (lowerPath.endsWith(endpoint)) return build(parts, parts.path);
  if (replaceable.test(parts.path)) {
    return build(parts, parts.path.replace(replaceable, "") + endpoint);
  }
  if (hasVersionSegment(parts.path)) return build(parts, parts.path + endpoint);
  return build(parts, `${parts.path}/v1${endpoint}`);
}

function resolveGemini(parts: UrlParts, model: string): string {
  const query = withAltSse(parts.query);
  if (parts.verbatim) return build(parts, parts.path, query);
  const method = /:(?:stream)?generateContent$/i;
  if (method.test(parts.path)) {
    return build(parts, parts.path.replace(method, ":streamGenerateContent"), query);
  }
  let base = parts.path.replace(/\/models(?:\/[^/]*)?$/i, "");
  if (!hasVersionSegment(base)) base += "/v1beta";
  const name = model.replace(/^models\//, "");
  return build(parts, `${base}/models/${encodeURIComponent(name)}:streamGenerateContent`, query);
}

function withAltSse(query: string): string {
  const kept = query.split("&").filter((pair) => pair !== "" && !/^alt=/i.test(pair));
  kept.push("alt=sse");
  return kept.join("&");
}

/** The URL with its query string removed, for logs and error messages (queries can carry keys). */
export function urlForDisplay(url: string): string {
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}
