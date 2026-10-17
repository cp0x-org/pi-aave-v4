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

export function useApyHistory(chainId: number, spoke: Address, reserveId: bigint, window: TimeWindow) {
  return useQuery({
    queryKey: ['api', 'apyHistory', chainId, spoke.toLowerCase(), reserveId.toString(), window],
    queryFn: () => fetchApyHistory(apiReserveId(chainId, spoke, reserveId), window),
    enabled: apiEnabled(),
    ...common
  });
}

export function useReserveHolders(chainId: number, spoke: Address, reserveId: bigint) {
  return useQuery({
    queryKey: ['api', 'holders', chainId, spoke.toLowerCase(), reserveId.toString()],
    queryFn: () => fetchReserveHolders(apiReserveId(chainId, spoke, reserveId)),
    enabled: apiEnabled(),
    ...common
  });
}

export function useActivities(user: Address | undefined, chainIds: number[]) {
  return useQuery({
    queryKey: ['api', 'activities', chainIds.join(','), user?.toLowerCase()],
    queryFn: () => fetchActivities(user!, chainIds),
    enabled: apiEnabled() && !!user,
    ...common
  });
}

export { apiEnabled };

export function useReserveExtras(chainId: number) {
  return useQuery({
    queryKey: ['api', 'reserveExtras', chainId],
    queryFn: () => fetchReserveExtras(chainId),
    enabled: apiEnabled(),
    ...common
  });
}

export function useHubHistory(chainId: number, hub: Address, window: TimeWindow) {
  return useQuery({
    queryKey: ['api', 'hubHistory', chainId, hub.toLowerCase(), window],
    queryFn: () => fetchHubHistory(chainId, hub, window),
    enabled: apiEnabled(),
    ...common
  });
}

export function useHubActivities(chainId: number, hub: Address) {
  return useQuery({
    queryKey: ['api', 'hubActivities', chainId, hub.toLowerCase()],
    queryFn: () => fetchHubActivities(chainId, hub),
    enabled: apiEnabled(),
    ...common
  });
}
