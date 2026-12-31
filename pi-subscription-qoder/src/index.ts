import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { autoLoginQoderFromEnvironment, getCachedCredentials } from "./auth/oauth.js";
import { isCacheStale, updateQoderModelsCache } from "./catalog.js";
import { registerQoderCreditDisplay } from "./credit-display.js";
import { applyCachedChatEndpoint, refreshChatEndpoint } from "./endpoints.js";
import { isEnterpriseEnabled, registerQoderEnterpriseProvider } from "./enterprise/index.js";
import { streamQoder } from "./protocol/stream.js";
import { QODER_API, qoderProvider } from "./provider.js";
import { getQoderRegionConfig, QODER_MODES, type QoderMode } from "./region.js";

export { refreshQoderModelsForMode } from "./provider.js";

async function registerQoderApi(): Promise<void> {
  try {
    const compat = await import("@earendil-works/pi-ai/compat");
    const register = (compat as Record<string, unknown>).registerApiProvider;
    if (typeof register !== "function") return; // OMP / hosts without the export
    (register as (config: unknown, source: string) => void)(
      { api: QODER_API, stream: streamQoder, streamSimple: streamQoder },
      "provider:qoder",
    );
  } catch {
    // Host has no compat registry; registerProvider(streamSimple) is enough.
  }
}

async function refreshModelsAtStartup(mode: QoderMode): Promise<void> {
  const providerID = getQoderRegionConfig(mode).providerID;
  if (!isCacheStale(mode)) return;

  const credentials = getCachedCredentials("", providerID);
  if (!credentials?.access) return;

  const region = getQoderRegionConfig(mode);
  await updateQoderModelsCache(
    credentials.access,
    credentials.userID || "qoder-user",
    credentials.name || region.userNameFallback,
    credentials.email || region.userEmailFallback,
    mode,
  );
}

export default async function (pi: ExtensionAPI) {
  await registerQoderApi();

  for (const mode of QODER_MODES) {
    const providerID = getQoderRegionConfig(mode).providerID;
    // Apply the node that served the last successful chat before registering,
    // so the first turn after a restart does not repeat the failing route.
    applyCachedChatEndpoint(mode);
    try {
      await autoLoginQoderFromEnvironment(providerID, mode);
      const credentials = getCachedCredentials("", providerID);
      if (credentials?.access) {
        await refreshChatEndpoint(mode, {
          userID: credentials.userID || "qoder-user",
          authToken: credentials.access,
          name: credentials.name,
          email: credentials.email,
          machineID: credentials.machineID,
        });
      }
      await refreshModelsAtStartup(mode);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[pi-subscription-qoder] Automatic login failed for ${providerID}: ${message}`);
    }
  }

  // Refresh the models cache once per session at startup if it is missing or
  // stale (>1h old), rather than on every message in the stream hot path.
  // Login/refresh are the other rebuild triggers; this covers the case where
  // the cache was deleted while the token is still valid.
  pi.on("session_start", async (_event, ctx) => {
    for (const mode of QODER_MODES) {
      try {
        const region = getQoderRegionConfig(mode);
        const providerID = region.providerID;
        const accessToken = await ctx.modelRegistry.getApiKeyForProvider(providerID);
        if (!accessToken || !isCacheStale(mode)) continue;
        const creds = getCachedCredentials(accessToken, providerID);
        const userID = creds?.userID || "qoder-user";
        const name = creds?.name || region.userNameFallback;
        const email = creds?.email || region.userEmailFallback;
        await updateQoderModelsCache(accessToken, userID, name, email, mode);
      } catch {
        // Best-effort: fall back to the existing cache / static models.
      }
    }
  });

  for (const mode of QODER_MODES) pi.registerProvider(getQoderRegionConfig(mode).providerID, qoderProvider(mode));

  // Enterprise (organization) models, opt-in and protocol-direct: no SDK.
  // The provider reuses the global site's hosts and the existing chat path;
  // see src/enterprise/models.ts for the endpoint conclusion.
  if (isEnterpriseEnabled()) {
    try {
      await registerQoderEnterpriseProvider(pi);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[pi-subscription-qoder] Enterprise provider failed to register: ${message}`);
    }
  }

  registerQoderCreditDisplay(pi);
}
