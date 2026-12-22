import { formatUnits } from 'viem';
import type { ReserveHolder } from '../../src/api/queries';

export type Delta = [string, bigint];
export function shareChanges(type: string, args: Record<string, unknown>): Delta[] {
  const user = String(args.user).toLowerCase();
  const quantity = (name: string) => BigInt(String(args[name]));
  if (type === 'Supply') return [[user, quantity('suppliedShares')]];
  if (type === 'Withdraw') return [[user, -quantity('withdrawnShares')]];
  if (type === 'LiquidationCall') {
    const changes: Delta[] = [[user, -quantity('collateralSharesLiquidated')]];
    if (args.receiveShares) changes.push([String(args.liquidator).toLowerCase(), quantity('collateralSharesToLiquidator')]);
    return changes;
  }
  return [];
}

export function rankHolders(
  balances: Map<string, bigint>,
  total: bigint,
  assets: bigint,
  decimals: number,
  price: bigint
): ReserveHolder[] {
  let sum = 0n;
  for (const amount of balances.values()) {
    if (amount < 0n) throw Error('Negative holder shares');
    sum += amount;
  }
  if (sum !== total) throw Error('Incomplete share ledger');
  if (total === 0n) return [];
  if (price <= 0n) throw Error('Missing historical price');
  return [...balances]
    .filter(([, amount]) => amount > 0n)
    .sort(([a, x], [b, y]) => (x > y ? -1 : x < y ? 1 : a.localeCompare(b)))
    .slice(0, 10)
    .map(([address, shares]) => {
      const amount = formatUnits((shares * assets) / total, decimals);
      return { address, amount, amountUsd: (Number(amount) * Number(price)) / 1e8, weight: Number((shares * 10n ** 18n) / total) / 1e18 };
    });
}

type Asset = { assetId: string; depositsUsd: number; borrowsUsd: number; availableLiquidityUsd: number };
export function combineHub(rows: Asset[], expected: number) {
  const unique = new Map<string, Asset>();
  for (const row of rows) {
    const prev = unique.get(row.assetId);
    if (prev && ['depositsUsd', 'borrowsUsd', 'availableLiquidityUsd'].some((k) => prev[k as keyof Asset] !== row[k as keyof Asset]))
      throw Error('Conflicting hub asset prices');
    unique.set(row.assetId, row);
  }
  if (unique.size !== expected) throw Error('Incomplete asset coverage');
  let depositsUsd = 0,
    borrowsUsd = 0,
    availableLiquidityUsd = 0;
  for (const row of unique.values()) {
    depositsUsd += row.depositsUsd;
    borrowsUsd += row.borrowsUsd;
    availableLiquidityUsd += row.availableLiquidityUsd;
  }
  return {
    depositsUsd,
    borrowsUsd,
    availableLiquidityUsd,
    utilization: borrowsUsd + availableLiquidityUsd > 0 ? borrowsUsd / (borrowsUsd + availableLiquidityUsd) : 0
  };
}
