import { isAddress } from 'viem';
import type { TimeWindow } from './queries';

type Reserve = { chainId: number; spoke: string; reserve: string };
type Hub = { chainId: number; hub: string };
export type Query =
  | (Reserve & { kind: 'holders' })
  | (Reserve & { kind: 'apy'; window: TimeWindow })
  | (Hub & { kind: 'hubHistory'; window: TimeWindow })
  | (Hub & { kind: 'hubActivity' })
  | { kind: 'activity'; user: string; chains: number[]; cursor?: string };

export type Section<T> = { data: T; asOf?: string; blocks?: Record<number, number> };
export const windows: Record<TimeWindow, number> = {
  LAST_DAY: 1,
  LAST_WEEK: 7,
  LAST_MONTH: 30,
  LAST_SIX_MONTHS: 180,
  LAST_YEAR: 365,
  ALL: Infinity
};
export const maxAgeMs = 2 * 60 * 60 * 1000;
const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
const decimal = (v: unknown) => text(v) && /^\d+(?:\.\d+)?$/.test(v) && Number.isFinite(Number(v));
const date = (v: unknown) => text(v) && Number.isFinite(Date.parse(v));
const address = (v: unknown) => text(v) && isAddress(v, { strict: false });
const list = (x: unknown, p: (r: Record<string, unknown>) => boolean) => Array.isArray(x) && x.every((v) => obj(v) && p(v));
const series = (x: unknown) => list(x, (r) => date(r.date) && num(r.rate));
export function validateSection(q: Query, data: unknown): boolean {
  switch (q.kind) {
    case 'holders':
      return list(data, (r) => address(r.address) && decimal(r.amount) && num(r.amountUsd) && num(r.weight) && r.weight <= 1);
    case 'apy':
      return obj(data) && series(data.supply) && series(data.borrow);
    case 'hubHistory':
      return list(
        data,
        (r) => date(r.date) && num(r.depositsUsd) && num(r.borrowsUsd) && num(r.availableLiquidityUsd) && num(r.utilization)
      );
    case 'activity':
    case 'hubActivity': {
      const requested = q.kind === 'activity' ? q.chains : [q.chainId];
      const rows = q.kind === 'activity' && obj(data) ? data.items : data;
      if (q.kind === 'activity' && (!obj(data) || (data.next != null && !text(data.next)))) return false;
      return list(
        rows,
        (r) =>
          num(r.chainId) &&
          requested.includes(r.chainId) &&
          text(r.type) &&
          ['Supply', 'Withdraw', 'Borrow', 'Repay'].includes(r.type) &&
          text(r.txHash) &&
          /^0x[0-9a-f]{64}$/i.test(r.txHash) &&
          address(r.spoke) &&
          text(r.spokeName) &&
          text(r.symbol) &&
          decimal(r.amount) &&
          date(r.timestamp) &&
          (q.kind !== 'hubActivity' || address(r.user)) &&
          (r.amountUsd === undefined || num(r.amountUsd))
      );
    }
  }
}

export async function loadSection<T>(
  query: Query,
  primary: () => Promise<T>,
  backup?: () => Promise<unknown>,
  signal?: AbortSignal
): Promise<Section<T>> {
  try {
    const data = await primary();
    if (!validateSection(query, data)) throw Error('Invalid market data');
    return { data };
  } catch (error) {
    if (!backup || signal?.aborted) throw error;
    const result = await backup();
    const chains = query.kind === 'activity' ? query.chains : [query.chainId];
    if (
      !obj(result) ||
      result.version !== 1 ||
      JSON.stringify(query) !== JSON.stringify(result.query) ||
      !text(result.asOf) ||
      !obj(result.blocks)
    )
      throw Error('Mismatched history response');
    const blocks = result.blocks;
    const age = Date.now() - Date.parse(result.asOf);
    if (
      !Number.isFinite(age) ||
      age > maxAgeMs ||
      age < -60000 ||
      !chains.every((c) => num(blocks[c]) && Number.isSafeInteger(blocks[c]) && Number(blocks[c]) > 0) ||
      !validateSection(query, result.data)
    )
      throw Error('Incomplete or stale history');
    return { data: result.data as T, asOf: result.asOf, blocks: blocks as Record<number, number> };
  }
}

export function backupReader(url: string | null | undefined, query: Query, signal: AbortSignal) {
  if (!url?.trim()) return;
  return async () => {
    const endpoint = new URL(url, window.location.origin);
    if (endpoint.origin !== window.location.origin) throw Error('Use a same-origin history proxy');
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(query),
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)])
    });
    if (!response.ok) throw Error('History unavailable');
    return response.json();
  };
}
