/**
 * Which AI provider serves a tool.
 */

import type { HostSettings, ProviderConfig } from "@toolery/protocol";
import { hasOwn } from "./json.ts";

/**
 * The provider the user chose for `toolId` in `toolProviders`; the first
 * provider when the tool has no choice or names a provider that does not
 * exist; null when no provider is set up.
 */
export function providerFor(settings: HostSettings, toolId: string): ProviderConfig | null {
  const providers = settings.ai?.providers ?? [];
  const chosen = settings.toolProviders && hasOwn(settings.toolProviders, toolId) ? settings.toolProviders[toolId] : undefined;
  return providers.find((provider) => provider.id === chosen) ?? providers[0] ?? null;
}
