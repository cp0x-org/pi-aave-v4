import { useCallback, useEffect } from 'react';
import { useAccount } from 'wagmi';
import useLocalStorage from './useLocalStorage';
import { DEFAULT_CHAIN_ID, isSupportedChainId, type ChainSelection } from 'config/chains';

/**
 * Network selection for browsing: a single chain or 'all'. Follows the connected wallet when it
 * switches to a supported network; otherwise the user's last choice (localStorage), default Ethereum.
 */
export function useSelectedChain(): [ChainSelection, (sel: ChainSelection) => void] {
  const [stored, setStored] = useLocalStorage<number | 'all'>('aave-v4-selected-chain', DEFAULT_CHAIN_ID);
  const { chainId: walletChainId, isConnected } = useAccount();

  useEffect(() => {
    if (isConnected && isSupportedChainId(walletChainId) && walletChainId !== stored && stored !== 'all') setStored(walletChainId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walletChainId, isConnected]);

  const sel: ChainSelection = stored === 'all' ? 'all' : isSupportedChainId(stored) ? stored : DEFAULT_CHAIN_ID;
  const setSel = useCallback((s: ChainSelection) => setStored(s), [setStored]);
  return [sel, setSel];
}
