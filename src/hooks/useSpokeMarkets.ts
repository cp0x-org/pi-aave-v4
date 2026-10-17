import { useQueries, useQuery } from '@tanstack/react-query';
import { useConfig, usePublicClient } from 'wagmi';
import { getPublicClient } from 'wagmi/actions';
import type { Address } from 'viem';
import { fetchSpokeMarkets, type SpokeContext } from 'protocol/reads';
import type { SpokeMarket } from 'protocol/types';
import { getDeployment, type SpokeConfig } from 'config/deployments';
import type { SupportedChainId } from 'config/chains';

export const MARKETS_REFETCH_MS = 20_000;

export const spokeContext = (chainId: number, spoke: SpokeConfig): SpokeContext => {
  const dep = getDeployment(chainId);
  return {
    chainId,
    spoke: spoke.address,
    oracle: spoke.oracle,
    knownSymbols: Object.fromEntries(Object.entries(dep?.assets ?? {}).map(([a, m]) => [a, m.symbol]))
  };
};

export const marketsQueryKey = (chainId: number, spoke: Address) => ['markets', chainId, spoke.toLowerCase()] as const;

/** All reserves of one spoke (a "market" in the UI). Works without a wallet (reads via the configured RPC for `chainId`). */
export function useSpokeMarkets(chainId: number, spoke: SpokeConfig | undefined) {
  const client = usePublicClient({ chainId });
  return useQuery({
    queryKey: marketsQueryKey(chainId, spoke?.address ?? '0x'),
    queryFn: () => fetchSpokeMarkets(client!, spokeContext(chainId, spoke!)),
    enabled: !!client && !!spoke,
    refetchInterval: MARKETS_REFETCH_MS,
    staleTime: MARKETS_REFETCH_MS / 2
  });
}

export interface MarketRow extends SpokeMarket {
  spokeKey: string;
  spokeName: string;
  hubName: string;
}

/** Every reserve of every configured spoke on the given networks, flattened with market/hub names. */
export function useAllMarkets(chainIds: SupportedChainId[]) {
  const config = useConfig();
  const targets = chainIds.flatMap((chainId) => (getDeployment(chainId)?.spokes ?? []).map((spoke) => ({ chainId, spoke })));
  const queries = useQueries({
    queries: targets.map(({ chainId, spoke }) => ({
      queryKey: marketsQueryKey(chainId, spoke.address),
      queryFn: () => fetchSpokeMarkets(getPublicClient(config, { chainId })!, spokeContext(chainId, spoke)),
      refetchInterval: MARKETS_REFETCH_MS,
      staleTime: MARKETS_REFETCH_MS / 2
    }))
  });

  const rows: MarketRow[] = [];
  queries.forEach((q, i) => {
    const { chainId, spoke } = targets[i];
    const dep = getDeployment(chainId);
    for (const m of q.data ?? []) {
      const hub = dep?.hubs.find((h) => h.address.toLowerCase() === m.reserve.hub.toLowerCase());
      rows.push({ ...m, spokeKey: spoke.key, spokeName: spoke.name, hubName: hub?.name ?? `${m.reserve.hub.slice(0, 6)}…` });
    }
  });

  return {
    rows,
    isLoading: queries.some((q) => q.isLoading),
    isFetched: queries.every((q) => q.isFetched),
    errors: queries
      .map((q, i) => (q.error ? { chainId: targets[i].chainId, spoke: targets[i].spoke, error: q.error as Error } : null))
      .filter(Boolean) as {
      chainId: number;
      spoke: SpokeConfig;
      error: Error;
    }[],
    refetch: () => queries.forEach((q) => q.refetch())
  };
}
