import { useCallback } from 'react';
import { isAddress, type Address } from 'viem';
import { useAccount } from 'wagmi';
import useLocalStorage from './useLocalStorage';

/** Address entered manually to browse positions without a wallet (read-only). */
export function useWatchAddress(): [Address | undefined, (a: string | undefined) => void] {
  const [stored, setStored] = useLocalStorage<string>('aave-v4-watch-address', '');
  const set = useCallback((a: string | undefined) => setStored(a && isAddress(a) ? a : ''), [setStored]);
  return [stored && isAddress(stored) ? (stored as Address) : undefined, set];
}

/** Address whose positions are displayed: the connected wallet, else the watched address. */
export function useViewAddress(): { address: Address | undefined; isWatching: boolean; isConnected: boolean } {
  const { address, isConnected } = useAccount();
  const [watch] = useWatchAddress();
  if (isConnected && address) return { address, isWatching: false, isConnected: true };
  return { address: watch, isWatching: !!watch, isConnected: false };
}
