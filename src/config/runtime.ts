import type { SupportedChainId } from './chains';

/**
 * Runtime configuration read from `window._env_`, which is set by `public/config.js` (loaded in index.html before the bundle).
 * Lets a self-hosted instance set RPC endpoints, WalletConnect id and API URL without rebuilding: the file is swapped at deploy
 * time (Docker volume, static host), so no key ends up in the build artifacts.
 */
export interface RuntimeConfig {
  WALLETCONNECT_PROJECT_ID?: string;
  /** string = endpoint, null = API disabled, empty/undefined = build-time default (VITE_AAVE_API_URL) */
  AAVE_API_URL?: string | null;
  /** Optional same-origin path to the independent, read-only history service. */
  AAVE_HISTORY_URL?: string | null;
  /** keyed by chain id (`{ 1: 'https://…', 8453: ['…', '…'] }`) */
  RPC_URLS?: Record<string, string | string[] | undefined>;
}

declare global {
  interface Window {
    _env_?: RuntimeConfig;
  }
}

const isNonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

export const runtimeConfig: RuntimeConfig = (typeof window !== 'undefined' && window._env_) || {};

/** WalletConnect project id: runtime config first, then VITE_WALLETCONNECT_PROJECT_ID. */
export const resolveWalletConnectProjectId = (): string | undefined => {
  const rt = runtimeConfig.WALLETCONNECT_PROJECT_ID;
  if (isNonEmpty(rt)) return rt.trim();
  return (import.meta.env.VITE_WALLETCONNECT_PROJECT_ID as string | undefined)?.trim() || undefined;
};

/** Aave API URL: runtime config first (null disables), then VITE_AAVE_API_URL. */
export const resolveApiUrl = (): string | undefined => {
  const rt = runtimeConfig.AAVE_API_URL;
  if (rt === null) return undefined;
  if (isNonEmpty(rt)) return rt.trim();
  return (import.meta.env.VITE_AAVE_API_URL as string | undefined)?.trim() || undefined;
};

/** Operator-provided RPC URLs for a chain from runtime config (may be empty). */
export const runtimeRpcUrls = (chainId: SupportedChainId): string[] => {
  const entry = runtimeConfig.RPC_URLS?.[String(chainId)];
  const list = Array.isArray(entry) ? entry : [entry];
  return list.filter(isNonEmpty).map((u) => u.trim());
};
