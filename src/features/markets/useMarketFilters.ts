import { useMemo, useState } from 'react';
import type { MarketRow } from 'hooks/useSpokeMarkets';
import { assetDisplay } from 'config/names';

export type SortOrder = 'asc' | 'desc';

export interface MarketFilterState {
  hubs: string[];
  spokes: string[];
  search: string;
}

export function useMarketFilters<K extends string>(
  rows: MarketRow[],
  defaultSort: K,
  defaultOrder: SortOrder,
  sorters: Record<K, (a: MarketRow, b: MarketRow) => number>
) {
  const [filters, setFilters] = useState<MarketFilterState>({ hubs: [], spokes: [], search: '' });
  const [sortField, setSortField] = useState<K>(defaultSort);
  const [sortOrder, setSortOrder] = useState<SortOrder>(defaultOrder);

  const hubOptions = useMemo(() => Array.from(new Set(rows.map((r) => r.hubName))).sort(), [rows]);
  const spokeOptions = useMemo(() => Array.from(new Set(rows.map((r) => r.spokeName))).sort(), [rows]);

  const filtered = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    const list = rows.filter(
      (r) =>
        (filters.hubs.length === 0 || filters.hubs.includes(r.hubName)) &&
        (filters.spokes.length === 0 || filters.spokes.includes(r.spokeName)) &&
        (!q ||
          r.symbol.toLowerCase().includes(q) ||
          assetDisplay(r.chainId, r.reserve.underlying, r.symbol).name.toLowerCase().includes(q) ||
          assetDisplay(r.chainId, r.reserve.underlying, r.symbol).symbol.toLowerCase().includes(q) ||
          r.reserve.underlying.toLowerCase() === q)
    );
    const cmp = sorters[sortField];
    const mult = sortOrder === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => mult * cmp(a, b));
  }, [rows, filters, sortField, sortOrder, sorters]);

  const requestSort = (field: K, defaultDir: SortOrder = 'desc') => {
    if (sortField === field) setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    else {
      setSortField(field);
      setSortOrder(defaultDir);
    }
  };

  return { filters, setFilters, hubOptions, spokeOptions, filtered, sortField, sortOrder, requestSort };
}

export const cmpBigint = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0);
export const cmpNullableBigint = (a: bigint | null, b: bigint | null) => {
  if (a === null && b === null) return 0;
  if (a === null) return 1; // unlimited sorts as largest
  if (b === null) return -1;
  return cmpBigint(a, b);
};
