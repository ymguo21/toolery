/**
 * Entry of the bundled core script (dist/core.js). Evaluated once as a
 * classic script; leaves `tooleryCore` (a CoreGlobal) on the global object.
 */

import { steps as runtimeSteps } from "@toolery/runtime";
import { steps as diffSteps } from "@toolery/steps-diff";
import { steps as textSteps } from "@toolery/steps-text";
import { createCore, providerOriginJson, sameOrigin } from "./core.ts";
import { NATIVE_API_VERSION, type CoreGlobal } from "./native.ts";

declare const __TOOLERY_TARGET__: string[];

const coreSteps = { ...runtimeSteps, ...textSteps, ...diffSteps };

const api: CoreGlobal = {
  nativeApiVersion: NATIVE_API_VERSION,
  build: {
    target: [...__TOOLERY_TARGET__],
    coreSteps: Object.keys(coreSteps).sort(),
  },
  createCore: (native) => createCore(native, { coreSteps }),
  providerOrigin: providerOriginJson,
  sameOrigin,
};

// Read-only and not configurable, so step code evaluated later in the same
// context cannot swap the object. The host should still take its reference
// right after evaluating this script, before any tool code runs.
Object.defineProperty(globalThis, "tooleryCore", { value: Object.freeze(api), writable: false, enumerable: false, configurable: false });
