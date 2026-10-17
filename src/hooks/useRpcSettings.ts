import { useCallback } from 'react';
import useLocalStorage from './useLocalStorage';
import { CHAINS, type SupportedChainId } from 'config/chains';
import { runtimeRpcUrls } from 'config/runtime';

export const RPC_STORAGE_KEY = 'aave-v4-rpc';
export type RpcSettings = Partial<Record<SupportedChainId, string>>;

export function readRpcSettings(): RpcSettings {
  try {
    const raw = localStorage.getItem(RPC_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as RpcSettings) : {};
  } catch {
    return {};
  }
}

const dedupe = (urls: string[]) => Array.from(new Set(urls));

/** Default RPC URLs for a chain (no user input): operator's runtime config.js endpoints first, then the bundled public ones. */
export const defaultRpcUrlsFor = (chainId: SupportedChainId): string[] => dedupe([...runtimeRpcUrls(chainId), ...CHAINS[chainId].rpcs]);

/** RPC URLs for a chain: the user's custom endpoint first (if any), then the defaults (runtime config.js → bundled). */
export const rpcUrlsFor = (chainId: SupportedChainId, settings: RpcSettings): string[] => {
  const custom = settings[chainId]?.trim();
  const defaults = defaultRpcUrlsFor(chainId);
  return custom ? dedupe([custom, ...defaults]) : defaults;
};

export function useRpcSettings() {
  const [settings, setSettings] = useLocalStorage<RpcSettings>(RPC_STORAGE_KEY, {});
  const setCustom = useCallback(
    (chainId: SupportedChainId, url: string | undefined) =>
      setSettings((prev) => {
        const next = { ...prev };
        if (url && url.trim()) next[chainId] = url.trim();
        else delete next[chainId];
        return next;
      }),
    [setSettings]
  );
  return { settings, setCustom, reset: () => setSettings({}) };
}
