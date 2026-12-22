import { gql } from './client';

function quantity(raw: unknown) {
  if ((typeof raw !== 'string' && typeof raw !== 'number') || String(raw).trim() === '' || !Number.isFinite(Number(raw)))
    throw Error('Missing numeric field');
  return Number(raw);
}

export type TimeWindow = 'LAST_DAY' | 'LAST_WEEK' | 'LAST_MONTH' | 'LAST_SIX_MONTHS' | 'LAST_YEAR' | 'ALL';

export interface ApySample {
  date: string;
  /** fraction, e.g. 0.0523 */
  rate: number;
}

export async function fetchApyHistory(reserveId: string, window: TimeWindow): Promise<{ supply: ApySample[]; borrow: ApySample[] }> {
  const data = await gql<{
    supply: { date: string; avgRate: { value: string } }[];
    borrow: { date: string; avgRate: { value: string } }[];
  }>(
    `query($reserve: ReserveId!, $window: TimeWindow!) {
      supply: supplyApyHistory(request:{reserve:$reserve, window:$window}) { date avgRate { value } }
      borrow: borrowApyHistory(request:{reserve:$reserve, window:$window}) { date avgRate { value } }
    }`,
    { reserve: reserveId, window }
  );
  const map = (xs: { date: string; avgRate: { value: string } }[]) => xs.map((x) => ({ date: x.date, rate: quantity(x.avgRate.value) }));
  return { supply: map(data.supply), borrow: map(data.borrow) };
}

export interface ReserveHolder {
  address: string;
  /** token amount as decimal string */
  amount: string;
  amountUsd: number;
  /** share of reserve supply, fraction */
  weight: number;
}

export async function fetchReserveHolders(reserveId: string): Promise<ReserveHolder[]> {
  const data = await gql<{
    reserveHolders: {
      items: { address: string; amount: { amount: { value: string }; exchange: { value: string } }; weight: { value: string } }[];
    };
  }>(
    `query($reserve: ReserveId!) {
      reserveHolders(request:{reserve:{reserveId:$reserve}, pageSize:TEN, orderBy:{amount:DESC}}) {
        items { address amount { amount { value } exchange { value } } weight { value } }
      }
    }`,
    { reserve: reserveId }
  );
  return data.reserveHolders.items.map((h) => ({
    address: h.address,
    amount: h.amount.amount.value,
    amountUsd: quantity(h.amount.exchange.value),
    weight: quantity(h.weight.value)
  }));
}

export interface ActivityItem {
  type: string;
  user?: string;
  timestamp: string;
  txHash: string;
  spoke: string;
  spokeName: string;
  chainId: number;
  symbol: string;
  amount?: string;
  amountUsd?: number;
}

const AMOUNT = '{ amount { value } exchange { value } token { info { symbol } } }';

function mapActivity(it: Record<string, unknown>): ActivityItem {
  const typename = String(it.__typename);
  const amt = (it.supplied ?? it.withdrawn ?? it.borrowed ?? it.repaid) as
    | { amount: { value: string }; exchange: { value: string }; token: { info: { symbol: string } } }
    | undefined;
  const spoke = it.spoke as { name: string; address: string } | undefined;
  return {
    type: typename.replace(/Activity$/, ''),
    user: it.user ? String(it.user) : undefined,
    timestamp: String(it.timestamp ?? ''),
    txHash: String(it.txHash ?? ''),
    spoke: spoke?.address ?? '',
    spokeName: spoke?.name ?? '',
    chainId: quantity((it.chain as { chainId: number } | undefined)?.chainId ?? 0),
    symbol: amt?.token.info.symbol ?? '',
    amount: amt?.amount.value,
    amountUsd: amt ? quantity(amt.exchange.value) : undefined
  };
}

export async function fetchActivities(
  user: string,
  chainIds: number[],
  cursor?: string
): Promise<{ items: ActivityItem[]; next?: string }> {
  const data = await gql<{ activities: { items: Record<string, unknown>[]; pageInfo: { next?: string } } }>(
    `query($user: EvmAddress!, $chainIds: [ChainId!]!, $cursor: Cursor) {
      activities(request:{query:{chainIds:$chainIds}, user:$user, pageSize:FIFTY, cursor:$cursor}) {
        items {
          __typename
          ... on SupplyActivity { timestamp txHash spoke { name address } chain { chainId } supplied ${AMOUNT} }
          ... on WithdrawActivity { timestamp txHash spoke { name address } chain { chainId } withdrawn ${AMOUNT} }
          ... on BorrowActivity { timestamp txHash spoke { name address } chain { chainId } borrowed ${AMOUNT} }
          ... on RepayActivity { timestamp txHash spoke { name address } chain { chainId } repaid ${AMOUNT} }
        }
        pageInfo { next }
      }
    }`,
    { user, chainIds, cursor: cursor ?? null }
  );
  const items = data.activities.items.filter((it) => it.timestamp).map(mapActivity);
  return { items, next: data.activities.pageInfo.next ?? undefined };
}

export interface RewardInfo {
  /** fraction (0.0333 = 3.33%) */
  apy: number;
  token: string;
  endDate: string;
}

export interface ReserveExtras {
  /** estimated yield of the underlying token itself (LSTs, yield-bearing stables), fraction */
  underlyingApy: number;
  supplyRewards: RewardInfo[];
  borrowRewards: RewardInfo[];
}

export const extrasKey = (spoke: string, reserveId: bigint | string) => `${spoke.toLowerCase()}:${reserveId.toString()}`;

/** Per-reserve data that only the API knows: Merkl reward campaigns and underlying yield (matches pro.aave.com APY display). */
export async function fetchReserveExtras(chainId: number): Promise<Record<string, ReserveExtras>> {
  const data = await gql<{
    reserves: {
      onChainId: string;
      spoke: { address: string };
      summary: {
        underlyingApy: { value: string } | null;
        rewards: (
          | { __typename: 'MerklSupplyReward'; extraApy: { value: string }; payoutToken: { info: { symbol: string } }; endDate: string }
          | { __typename: 'MerklBorrowReward'; discountApy: { value: string }; payoutToken: { info: { symbol: string } }; endDate: string }
          | { __typename: string }
        )[];
      };
    }[];
  }>(
    `query($chainIds: [ChainId!]!) {
      reserves(request:{query:{chainIds:$chainIds}}) {
        onChainId spoke { address }
        summary {
          underlyingApy { value }
          rewards {
            __typename
            ... on MerklSupplyReward { extraApy { value } payoutToken { info { symbol } } endDate }
            ... on MerklBorrowReward { discountApy { value } payoutToken { info { symbol } } endDate }
          }
        }
      }
    }`,
    { chainIds: [chainId] }
  );
  const out: Record<string, ReserveExtras> = {};
  for (const r of data.reserves) {
    const e: ReserveExtras = { underlyingApy: quantity(r.summary.underlyingApy?.value ?? 0), supplyRewards: [], borrowRewards: [] };
    for (const rw of r.summary.rewards) {
      if (rw.__typename === 'MerklSupplyReward' && 'extraApy' in rw)
        e.supplyRewards.push({ apy: quantity(rw.extraApy.value), token: rw.payoutToken.info.symbol, endDate: rw.endDate });
      if (rw.__typename === 'MerklBorrowReward' && 'discountApy' in rw)
        e.borrowRewards.push({ apy: quantity(rw.discountApy.value), token: rw.payoutToken.info.symbol, endDate: rw.endDate });
    }
    out[extrasKey(r.spoke.address, r.onChainId)] = e;
  }
  return out;
}

export interface HubSample {
  date: string;
  depositsUsd: number;
  borrowsUsd: number;
  availableLiquidityUsd: number;
  utilization: number;
}

export async function fetchHubHistory(chainId: number, hub: string, window: TimeWindow): Promise<HubSample[]> {
  const data = await gql<{
    hubSummaryHistory: {
      date: string;
      deposits: { value: string };
      borrows: { value: string };
      availableLiquidity: { value: string };
      utilizationRate: { value: string };
    }[];
  }>(
    `query($hub: EvmAddress!, $chainId: ChainId!, $window: TimeWindow!) {
      hubSummaryHistory(request:{query:{hubInput:{address:$hub, chainId:$chainId}}, currency:USD, window:$window}) {
        date deposits { value } borrows { value } availableLiquidity { value } utilizationRate { value }
      }
    }`,
    { hub, chainId, window }
  );
  return data.hubSummaryHistory.map((s) => ({
    date: s.date,
    depositsUsd: quantity(s.deposits.value),
    borrowsUsd: quantity(s.borrows.value),
    availableLiquidityUsd: quantity(s.availableLiquidity.value),
    utilization: quantity(s.utilizationRate.value)
  }));
}

/** Latest activity of a hub (all users). */
export async function fetchHubActivities(chainId: number, hub: string): Promise<ActivityItem[]> {
  const data = await gql<{ activities: { items: Record<string, unknown>[] } }>(
    `query($hub: EvmAddress!, $chainId: ChainId!) {
      activities(request:{query:{hub:{address:$hub, chainId:$chainId}}, pageSize:TEN}) {
        items {
          __typename
          ... on SupplyActivity { timestamp txHash user spoke { name address } chain { chainId } supplied ${AMOUNT} }
          ... on WithdrawActivity { timestamp txHash user spoke { name address } chain { chainId } withdrawn ${AMOUNT} }
          ... on BorrowActivity { timestamp txHash user spoke { name address } chain { chainId } borrowed ${AMOUNT} }
          ... on RepayActivity { timestamp txHash user spoke { name address } chain { chainId } repaid ${AMOUNT} }
        }
      }
    }`,
    { hub, chainId }
  );
  // only the fragments above carry data; other activity kinds (collateral toggles, config refreshes) are skipped
  return data.activities.items.filter((it) => it.timestamp).map(mapActivity);
}
