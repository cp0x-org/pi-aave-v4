import { runtimeConfig } from 'config/runtime';
import { backupReader, loadSection, type Query } from './history';
import { useQuery } from '@tanstack/react-query';
import type { Address } from 'viem';
import { apiEnabled, apiReserveId } from './client';
import {
  fetchActivities,
  fetchApyHistory,
  fetchHubActivities,
  fetchHubHistory,
  fetchReserveExtras,
  fetchReserveHolders,
  type TimeWindow
} from './queries';

const common = { retry: 1, staleTime: 60_000, refetchOnWindowFocus: false } as const;

function useSection<T>(query: Query, primary: () => Promise<T>, enabled = true) {
  const endpoint = runtimeConfig.AAVE_HISTORY_URL;
  const result = useQuery({
    ...common,
    queryKey: ['api', 'section', endpoint, query],
    queryFn: ({ signal }) => loadSection(query, primary, backupReader(endpoint, query, signal), signal),
    enabled: apiEnabled() && enabled,
    refetchInterval: (state) => (state.state.data?.asOf || state.state.status === 'error' ? common.staleTime : false)
  });
  return {
    data: result.isError ? undefined : result.data?.data,
    asOf: result.isError ? undefined : result.data?.asOf,
    isLoading: result.isLoading,
    isError: result.isError
  };
}

export function useApyHistory(chainId: number, spoke: Address, reserveId: bigint, window: TimeWindow) {
  return useSection({ kind: 'apy', chainId, spoke, reserve: String(reserveId), window }, () =>
    fetchApyHistory(apiReserveId(chainId, spoke, reserveId), window)
  );
}

export function useReserveHolders(chainId: number, spoke: Address, reserveId: bigint) {
  return useSection({ kind: 'holders', chainId, spoke, reserve: String(reserveId) }, () =>
    fetchReserveHolders(apiReserveId(chainId, spoke, reserveId))
  );
}

export function useActivities(user: Address | undefined, chainIds: number[]) {
  return useSection(
    { kind: 'activity', chains: chainIds, user: user ?? '' },
    () => fetchActivities(user!, chainIds),
    !!user && chainIds.length > 0
  );
}

export { apiEnabled };

export function useReserveExtras(chainId: number) {
  const result = useQuery({
    queryKey: ['api', 'reserveExtras', chainId],
    queryFn: () => fetchReserveExtras(chainId),
    enabled: apiEnabled(),
    ...common
  });
  // An unsuccessful refetch can retain previously cached campaign data.
  return { data: result.isError ? undefined : result.data, isError: result.isError };
}

export function useHubHistory(chainId: number, hub: Address, window: TimeWindow) {
  return useSection({ kind: 'hubHistory', chainId, hub, window }, () => fetchHubHistory(chainId, hub, window));
}

export function useHubActivities(chainId: number, hub: Address) {
  return useSection({ kind: 'hubActivity', chainId, hub }, () => fetchHubActivities(chainId, hub));
}
