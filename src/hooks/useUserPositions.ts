import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useConfig } from 'wagmi';
import { getPublicClient } from 'wagmi/actions';
import type { Address } from 'viem';
import { fetchSpokeMarkets, fetchUserPositions, hasPosition, type UserContext } from 'protocol/reads';
import type { SpokeMarket, UserSpokePositions } from 'protocol/types';
import { getDeployment, type SpokeConfig } from 'config/deployments';
import type { SupportedChainId } from 'config/chains';
import { MARKETS_REFETCH_MS, spokeContext } from './useSpokeMarkets';

export const userQueryKey = (chainId: number, spoke: Address, user: Address) =>
  ['user', chainId, spoke.toLowerCase(), user.toLowerCase()] as const;

export interface SpokeUserData {
  chainId: SupportedChainId;
  spoke: SpokeConfig;
  markets: SpokeMarket[];
  positions: UserSpokePositions;
}

/** User positions on every configured spoke of the given networks. `user` may be a watched address. */
export function useUserPositions(chainIds: SupportedChainId[], user: Address | undefined) {
  const config = useConfig();
  const queryClient = useQueryClient();
  const targets = chainIds.flatMap((chainId) => (getDeployment(chainId)?.spokes ?? []).map((spoke) => ({ chainId, spoke })));

  const queries = useQueries({
    queries: targets.map(({ chainId, spoke }) => ({
      queryKey: userQueryKey(chainId, spoke.address, user ?? '0x'),
      queryFn: async (): Promise<SpokeUserData> => {
        const client = getPublicClient(config, { chainId })!;
        const dep = getDeployment(chainId)!;
        const ctx = spokeContext(chainId, spoke);
        // reuse cached markets when fresh; otherwise fetch (markets are needed to interpret positions)
        const markets = await queryClient.fetchQuery({
          queryKey: ['markets', chainId, spoke.address.toLowerCase()],
          queryFn: () => fetchSpokeMarkets(client, ctx),
          staleTime: MARKETS_REFETCH_MS / 2
        });
        const uctx: UserContext = { chainId, spoke: spoke.address, user: user!, nativeTokenGateway: dep.nativeTokenGateway };
        const positions = await fetchUserPositions(client, uctx, markets);
        return { chainId, spoke, markets, positions };
      },
      enabled: !!user,
      refetchInterval: MARKETS_REFETCH_MS,
      staleTime: MARKETS_REFETCH_MS / 2
    }))
  });

  const data = queries.map((q) => q.data).filter(Boolean) as SpokeUserData[];
  return {
    data,
    withPositions: data.filter((d) => hasPosition(d.positions)),
    isLoading: !!user && queries.some((q) => q.isLoading),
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

/** Positions of one user on one spoke (for the reserve page). */
export function useSpokeUser(chainId: SupportedChainId, spoke: SpokeConfig | undefined, user: Address | undefined) {
  const all = useUserPositions([chainId], user);
  const entry = spoke ? all.data.find((d) => d.spoke.address.toLowerCase() === spoke.address.toLowerCase()) : undefined;
  return { ...all, entry };
}
