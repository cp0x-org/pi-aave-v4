import { decodeEventLog, formatUnits, toEventSelector, type Address, type PublicClient } from 'viem';
import { hubAbi, spokeAbi } from '../../src/abi';
import { historyDeployment, type HistoryDeployment } from './catalog';
import { fetchSpokeMarkets } from '../../src/protocol/reads';
import type { SpokeMarket } from '../../src/protocol/types';
import { aprToApy } from '../../src/protocol/math/rates';
import { amountToUsd } from '../../src/protocol/math/units';
import { combineHub, rankHolders, shareChanges } from './accounting';
import { HistoryStore, type EventRow } from './store';

type Meta = { chainId: number; spoke: string; reserve: string; hub: string; symbol: string; decimals: number };
type RecordLog = {
  eventName: string;
  address: string;
  args: Record<string, unknown>;
  transactionHash: string;
  logIndex: number;
  blockNumber: bigint;
};
const amountField: Record<string, string> = {
  Supply: 'suppliedAmount',
  Withdraw: 'withdrawnAmount',
  Borrow: 'drawnAmount',
  Repay: 'totalAmountRepaid',
  LiquidationCall: 'collateralAmountRemoved'
};
const topics = new Set(
  spokeAbi
    .filter((e) => e.type === 'event' && (e.name === 'AddReserve' || Object.hasOwn(amountField, e.name)))
    .map((e) => toEventSelector(e as Parameters<typeof toEventSelector>[0]))
);
const hour = 3600000;
const lower = (s: string) => s.toLowerCase();

export function convertLog(chainId: number, log: RecordLog, time: number, catalog: Map<string, Meta>): EventRow {
  const { eventName: type, args } = log;
  const spoke = lower(log.address);
  const reserve = String(type === 'LiquidationCall' ? args.collateralReserveId : args.reserveId);
  const meta = catalog.get(spoke + ':' + reserve);
  if (!meta || meta.chainId !== chainId) throw Error('Unrecognized reserve in event stream');
  if (type === 'AddReserve' && lower(String(args.hub)) !== meta.hub) throw Error('Listing hub does not match the reserve');
  const amount = type === 'AddReserve' ? '' : formatUnits(BigInt(String(args[amountField[type]])), meta.decimals);
  return {
    chainId,
    spoke,
    hub: meta.hub,
    reserve,
    owner: type === 'AddReserve' ? '' : lower(String(args.user)),
    type,
    block: Number(log.blockNumber),
    idx: log.logIndex,
    hash: log.transactionHash,
    time,
    symbol: meta.symbol,
    amount,
    changes: shareChanges(type, args)
  };
}

async function blockAt(client: PublicClient, n: number) {
  const block = await client.getBlock({ blockNumber: BigInt(n) });
  if (block.number !== BigInt(n) || !block.hash) throw Error('Unexpected block header');
  return block;
}

// Check both sides of the first deployment without querying unrelated blocks back to genesis.
const firstProxy = new Map([
  [8453, 51478830],
  [43114, 89721383]
]);

async function deploymentBlock(client: PublicClient, dep: HistoryDeployment, height: number) {
  const deployed = async (n: number) => {
    for (const s of dep.spokes) {
      const code = await client.getCode({ address: s.address, blockNumber: BigInt(n) });
      if (code && code !== '0x') return true;
    }
    return false;
  };
  const first = firstProxy.get(dep.chainId);
  if (first === undefined) return firstBlock(0, height, deployed);
  if (first > height || (await deployed(first - 1)) || !(await deployed(first))) throw Error('Unverified deployment block');
  return first;
}

async function commonHead(client: PublicClient, logs: PublicClient, chainId: number) {
  const head = await client.getBlock({ blockTag: 'finalized' });
  if (client === logs) return head;
  if ((await logs.getChainId()) !== chainId) throw Error('Wrong log network');
  const other = await logs.getBlock({ blockTag: 'finalized' });
  const shared = other.number < head.number ? await blockAt(client, Number(other.number)) : head;
  const logHead = shared.number === other.number ? other : await blockAt(logs, Number(shared.number));
  if (!shared.hash || shared.hash !== logHead.hash) throw Error('Inconsistent finalized block');
  return shared;
}

async function firstBlock(low: number, high: number, match: (num: number) => Promise<boolean>) {
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (await match(mid)) high = mid;
    else low = mid + 1;
  }
  return low;
}

export async function marketState(client: PublicClient, dep: HistoryDeployment, height: number) {
  const blockNumber = BigInt(height);
  const knownSymbols = Object.fromEntries(Object.entries(dep.assets).map(([a, m]) => [a, m.symbol]));
  const result: SpokeMarket[] = [];
  for (const s of dep.spokes) {
    const bytecode = await client.getCode({ address: s.address, blockNumber });
    if (!bytecode || bytecode === '0x') continue;
    const oracle = await client.readContract({ address: s.address, abi: spokeAbi, functionName: 'ORACLE', blockNumber });
    const rows = await fetchSpokeMarkets(client, { chainId: dep.chainId, spoke: s.address, oracle, knownSymbols }, blockNumber);
    result.push(...rows);
  }
  return result;
}

export function catalogFor(markets: SpokeMarket[]) {
  const catalog = new Map<string, Meta>();
  for (const m of markets) {
    const spoke = lower(m.spoke),
      reserve = String(m.reserve.reserveId);
    const key = spoke + ':' + reserve;
    if (catalog.has(key)) throw Error('Duplicate reserve');
    catalog.set(key, { chainId: m.chainId, spoke, reserve, hub: lower(m.reserve.hub), symbol: m.symbol, decimals: m.reserve.decimals });
  }
  return catalog;
}

export async function collectEvents(
  client: PublicClient,
  dep: HistoryDeployment,
  catalog: Map<string, Meta>,
  first: number,
  last: number,
  source = client
) {
  const logs = await source.getLogs({ address: dep.spokes.map((s) => s.address), fromBlock: BigInt(first), toBlock: BigInt(last) });
  const events: EventRow[] = [];
  const blocks = new Map<bigint, { hash: string; timestamp: bigint }>();
  for (const log of logs) {
    if (!log.topics[0] || !topics.has(log.topics[0])) continue;
    if (log.removed || log.blockNumber == null || log.transactionHash == null || log.logIndex == null) throw Error('Unfinalized event');
    if (log.blockNumber < first || log.blockNumber > last) throw Error('Event outside block range');
    const decoded = decodeEventLog({ abi: spokeAbi, data: log.data, topics: log.topics, strict: true });
    let block = blocks.get(log.blockNumber);
    if (!block) {
      const { hash, timestamp } = await blockAt(client, Number(log.blockNumber));
      block = { hash, timestamp };
      blocks.set(log.blockNumber, block);
    }
    if (block.hash !== log.blockHash) throw Error('Event block reorganized');
    const time = Number(block.timestamp) * 1000;
    events.push(
      convertLog(dep.chainId, { ...log, eventName: decoded.eventName, args: decoded.args as Record<string, unknown> }, time, catalog)
    );
  }
  return events;
}

type Sample = { kind: string; address: string; reserve: string; data: unknown };
export async function rateSamples(client: PublicClient, markets: SpokeMarket[], block: number) {
  const samples: Sample[] = [];
  const hubs = new Set(markets.map((m) => m.reserve.hub));
  for (const m of markets) {
    if (m.price <= 0n) throw Error('Missing price');
    samples.push({
      kind: 'apy',
      address: lower(m.spoke),
      reserve: String(m.reserve.reserveId),
      data: { supply: aprToApy(m.supplyAprRay), borrow: aprToApy(m.borrowAprRay) }
    });
  }
  for (const hub of hubs) {
    const assets = markets
      .filter((m) => m.reserve.hub === hub)
      .map((m) => {
        const usd = (n: bigint) => amountToUsd(n, m.reserve.decimals, m.price);
        return {
          assetId: String(m.reserve.assetId),
          depositsUsd: usd(m.hub.totalAdded),
          borrowsUsd: usd(m.hub.totalDrawn + m.hub.totalPremium),
          availableLiquidityUsd: usd(m.hub.liquidity)
        };
      });
    const count = await client.readContract({ abi: hubAbi, address: hub, functionName: 'getAssetCount', blockNumber: BigInt(block) });
    // A hub can contain assets without a price on any configured Spoke. Do not publish a partial total.
    if (new Set(assets.map((a) => a.assetId)).size !== Number(count)) {
      console.warn('Missing hub asset prices', hub.slice(-4), block);
      continue;
    }
    samples.push({ kind: 'hubHistory', address: lower(hub), reserve: '', data: combineHub(assets, Number(count)) });
  }
  return samples;
}

export async function holderSamples(client: PublicClient, db: HistoryStore, markets: SpokeMarket[], block: number) {
  const samples: Sample[] = [];
  for (const m of markets) {
    const id = m.reserve.reserveId,
      spoke = lower(m.spoke),
      reserve = String(id);
    const common = { abi: spokeAbi, address: m.spoke, blockNumber: BigInt(block) } as const;
    const total = await client.readContract({ ...common, functionName: 'getReserveSuppliedShares', args: [id] });
    const balances = db.balances(m.chainId, spoke, reserve);
    const largest = rankHolders(balances, total, m.totalSupplied, m.reserve.decimals, m.price);
    // Resolve the displayed balances on the same block, preserving Hub rounding and virtual shares.
    const holders = await Promise.all(
      largest.map(async (h) => {
        const address = h.address as Address;
        const [shares, assets] = await Promise.all([
          client.readContract({ ...common, functionName: 'getUserSuppliedShares', args: [id, address] }),
          client.readContract({ ...common, functionName: 'getUserSuppliedAssets', args: [id, address] })
        ]);
        if (shares !== balances.get(h.address)) throw Error('Holder share mismatch');
        return { ...h, amount: formatUnits(assets, m.reserve.decimals), amountUsd: amountToUsd(assets, m.reserve.decimals, m.price) };
      })
    );
    samples.push({ kind: 'holders', address: spoke, reserve, data: holders });
  }
  return samples;
}

export async function sync(
  client: PublicClient,
  db: HistoryStore,
  chainId: number,
  chunk: number,
  signal: AbortSignal,
  bucketLimit = 24,
  logs = client
) {
  const dep = historyDeployment(chainId);
  if (!Number.isSafeInteger(chunk) || chunk < 1) throw Error('Invalid log range');
  if (!dep || (await client.getChainId()) !== chainId) throw Error('Wrong index network');
  const head = await commonHead(client, logs, chainId);
  const height = Number(head.number),
    time = Number(head.timestamp) * 1000;
  const markets = await marketState(client, dep, height);
  const catalog = catalogFor(markets);
  if (
    new Set(markets.map((m) => lower(m.spoke))).size !== dep.spokes.length ||
    new Set(markets.map((m) => lower(m.reserve.hub))).size !== dep.hubs.length
  )
    throw Error('Incomplete deployment coverage');
  const allowed = new Set(dep.hubs.map((h) => lower(h.address)));
  const registered = await client.multicall({
    allowFailure: false,
    blockNumber: head.number,
    contracts: markets.map((m) => ({
      address: m.reserve.hub,
      abi: hubAbi,
      functionName: 'isSpokeListed' as const,
      args: [m.reserve.assetId, m.spoke] as const
    }))
  });
  if (markets.some((m, i) => !allowed.has(lower(m.reserve.hub)) || registered[i] !== true)) throw Error('Unverified hub membership');
  db.bind(
    chainId,
    dep.spokes
      .map((s) => lower(s.address))
      .sort()
      .join(',')
  );
  let tip = db.tip(chainId);
  if (tip && tip.last > height) throw Error('RPC is behind the saved index');
  while (tip && (await blockAt(client, tip.last)).hash !== tip.hash) {
    db.rewind(chainId, tip.first - 1);
    tip = db.tip(chainId);
  }
  const first = db.first(chainId) ?? (await deploymentBlock(client, dep, height));
  const startTime = Number((await blockAt(client, first)).timestamp) * 1000;
  db.startTime(chainId, startTime);
  for (let start = tip ? tip.last + 1 : first; start <= height; start += chunk) {
    signal.throwIfAborted();
    const last = Math.min(start + chunk - 1, height);
    const end = await blockAt(client, last);
    if (logs !== client) {
      const [left, right] = await Promise.all([blockAt(client, start), blockAt(logs, start)]);
      if (left.hash !== right.hash || (await blockAt(logs, last)).hash !== end.hash) throw Error('Log range is on another chain');
    }
    const events = await collectEvents(client, dep, catalog, start, last, logs);
    if ((await blockAt(client, last)).hash !== end.hash || (logs !== client && (await blockAt(logs, last)).hash !== end.hash))
      throw Error('Range changed while reading');
    db.append({ chainId, first: start, last, events, hash: end.hash, time: Number(end.timestamp) * 1000 });
  }
  const holders = await holderSamples(client, db, markets, height);
  if ((await blockAt(client, height)).hash !== head.hash) throw Error('Snapshot changed while reading');
  db.batch(chainId, height, time, holders, false);
  db.markVerified(chainId, height, head.hash);
  console.log('Indexed', chainId, height, catalog.size, 'reserves');
  // Newest first. A short window can be served while the older buckets are still backfilling.
  let hi = height,
    budget = bucketLimit;
  for (let t = Math.floor(time / hour) * hour; t >= startTime; t -= hour) {
    signal.throwIfAborted();
    if (db.sampled(chainId, t)) continue;
    if (budget-- <= 0) break;
    const block = await firstBlock(first, hi, async (n) => Number((await blockAt(client, n)).timestamp) * 1000 >= t);
    hi = block;
    const rows = await marketState(client, dep, block);
    const samples = await rateSamples(client, rows, block);
    db.batch(chainId, block, t, samples);
  }
}
