/**
 * Optional Aave V4 GraphQL API client (history, holders, activity). Never required for core functions:
 * every hook built on it degrades to "no data" when the endpoint is unset or unreachable.
 * Point VITE_AAVE_API_URL (build) or AAVE_API_URL in public/config.js (runtime) at https://api.v4.aave.com/graphql or at your own proxy.
 */
import { getAddress } from 'viem';
import { resolveApiUrl } from 'config/runtime';

export const API_URL: string | undefined = resolveApiUrl();
export const apiEnabled = () => !!API_URL;

export class ApiError extends Error {}

export async function gql<T>(query: string, variables: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
  if (!API_URL) throw new ApiError('API disabled');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  signal?.addEventListener('abort', () => controller.abort());
  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
      signal: controller.signal
    });
    if (!res.ok) throw new ApiError(`API HTTP ${res.status}`);
    const json = (await res.json()) as { data?: T; errors?: { message: string }[] };
    if (json.errors?.length) throw new ApiError(json.errors.map((e) => e.message).join('; '));
    if (!json.data) throw new ApiError('API returned no data');
    return json.data;
  } finally {
    clearTimeout(timer);
  }
}

/** API reserve id = base64("<chainId>::<checksummed spoke>::<reserveId>") */
export const apiReserveId = (chainId: number, spoke: string, reserveId: bigint): string =>
  btoa(`${chainId}::${getAddress(spoke)}::${reserveId.toString()}`);
