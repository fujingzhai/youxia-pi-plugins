import type { Api, Model, OAuthCredentials, RefreshModelsContext } from "@earendil-works/pi-ai";
import type { ProviderConfig, ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import {
  getCachedCredentials,
  loginQoderForMode,
  type QoderCredentials,
  refreshQoderTokenForMode,
} from "./auth/oauth.js";
import { fetchQoderUsageForMode } from "./auth/usage.js";
import { getCachedModels, staticCnModels, staticModels, updateQoderModelsCache } from "./catalog.js";
import { streamQoder } from "./protocol/stream.js";
import { getQoderBaseUrl, getQoderRegionConfig, type QoderMode } from "./region.js";
import { createQoderUsageProvider, type UsageProvider } from "./usage-provider.js";

// pi supports a `fetchUsage` hook on the oauth config at runtime, but it is not
// part of the published ProviderConfig type. Declare the extension locally.
type OAuthConfigWithUsage = NonNullable<ProviderConfig["oauth"]> & {
  fetchUsage: (credentials: OAuthCredentials) => Promise<unknown>;
};

export const QODER_API = "qoder-api" as Api;


function modelsForProvider(mode: QoderMode, providerID: string): Model<Api>[] {
  const cached = getCachedModels(mode);
  const modelsToUse = cached.length > 0 ? cached : mode === "cn" ? staticCnModels : staticModels;

  return modelsToUse.map((m) => ({
    ...m,
    provider: providerID,
    baseUrl: getQoderBaseUrl(mode),
  })) as unknown as Model<Api>[];
}

/**
 * Resolve the identity the catalog fetch needs from a refresh context: the
 * effective OAuth credential the host resolved, falling back to auth.json.
 * The host stores the full OAuthCredentials (including userID/email/name) it
 * persisted at login, so this is the authoritative identity; auth.json only
 * covers hosts whose store is not visible here.
 */
function resolveRefreshCredentials(context: RefreshModelsContext, providerID: string): QoderCredentials | null {
  const credential = context.credential;
  if (credential?.type === "oauth") {
    const oauth = credential as unknown as QoderCredentials;
    if (oauth.access) return oauth;
  }
  return getCachedCredentials("", providerID);
}

/**
 * Host-driven model refresh (dynamic-provider hook). The host calls this after
 * login, on session start, and when the model picker opens. The offline phase
 * (allowNetwork false) returns the current cached list without network; the
 * online phase fetches the live catalog with the effective credential first,
 * so a fresh login shows the real models without a restart.
 *
 * This is deliberately a top-level `refreshModels`, not `oauth.modifyModels`:
 * OMP does a whole-catalog structuredClone before invoking modifyModels and
 * its bundled catalog contains a non-cloneable model, which removes qoder
 * from `omp models` (see the NOTE on createQoderOAuth).
 */
export async function refreshQoderModelsForMode(
  mode: QoderMode,
  context: RefreshModelsContext,
): Promise<ProviderModelConfig[]> {
  const providerID = getQoderRegionConfig(mode).providerID;
  if (context.allowNetwork && !context.signal.aborted) {
    const creds = resolveRefreshCredentials(context, providerID);
    if (creds?.access) {
      const region = getQoderRegionConfig(mode);
      await updateQoderModelsCache(
        creds.access,
        creds.userID || "qoder-user",
        creds.name || region.userNameFallback,
        creds.email || region.userEmailFallback,
        mode,
      );
    }
  }
  return modelsForProvider(mode, providerID) as unknown as ProviderModelConfig[];
}

function createQoderOAuth(mode: QoderMode): OAuthConfigWithUsage {
  const region = getQoderRegionConfig(mode);
  return {
    name: region.loginName,
    login: (callbacks) => loginQoderForMode(callbacks, mode),
    refreshToken: (credentials) => refreshQoderTokenForMode(credentials, mode),
    getApiKey: (cred: OAuthCredentials) => cred.access,
    // NOTE: no `modifyModels` hook on purpose. OMP (Bun) does a whole-catalog
    // structuredClone before invoking it, and its bundled catalog contains a
    // model with a non-cloneable property -> "The object can not be cloned."
    // removes qoder from `omp models`. Models are supplied at registration
    // via `modelsForProvider` and refreshed by the startup/session cache hooks.
    fetchUsage: (credentials) => fetchQoderUsageForMode(credentials, mode),
  };
}

/** 不启动 Pi 的界面、自动登录或更新流程，供 Pi 和 Pi Roam 共用。 */
export function qoderProvider(mode: QoderMode) {
  const providerID = getQoderRegionConfig(mode).providerID;
  const oauth = createQoderOAuth(mode);
  // `usage` is OMP's slot for `omp usage`; pi's published ProviderConfig has no
  // such field, so the registered object is widened locally. pi ignores the key.
  const config: ProviderConfig & { usage?: UsageProvider } = {
    baseUrl: getQoderBaseUrl(mode),
    api: QODER_API,
    models: modelsForProvider(mode, providerID) as unknown as ProviderConfig["models"],
    // Host-driven refresh (see refreshQoderModelsForMode): without this the
    // host's post-login refresh skips qoder entirely and the static fallback
    // list stays visible until the process restarts.
    refreshModels: (context) => refreshQoderModelsForMode(mode, context),
    oauth: oauth as ProviderConfig["oauth"],
    // pi-coding-agent resolves its own nested @earendil-works/pi-ai copy, so the
    // structurally identical Model/Context types are nominally distinct here.
    streamSimple: streamQoder as unknown as ProviderConfig["streamSimple"],
    usage: createQoderUsageProvider(mode, providerID),
  };
  return config;
}
