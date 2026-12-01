/**
 * @toolery/core — the portable core packaged for JavaScriptCore, and the
 * boundary a native host implements.
 *
 * The product is dist/core.js (see the README). This module exports the
 * pieces for tests and for hosts written in JavaScript; nothing here is
 * needed to use the bundled script.
 */

export { createCore, providerOriginJson, sameOrigin, type CoreOptions } from "./core.ts";
export { NativeLink, checkNativeHost, checkSettings } from "./link.ts";
export { loadTools, type ToolRegistry } from "./tools.ts";
export { StepLoader, evaluateStepScript, type StepLoaderOptions } from "./steps.ts";
export { ERROR_CODES, errorInfoFrom } from "./json.ts";
export * from "./native.ts";
