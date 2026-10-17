/**
 * Captures on-chain Aave V4 data for one spoke (and optionally one user) at a fixed block,
 * plus the public API's view of the same reserves/user, into tests/fixtures/.
 * The API is used only as a test oracle here, never at runtime.
 *
 * Usage: pnpm tsx scripts/capture-fixtures.ts --chain 1 --spoke 0x94e7... [--user 0x...] [--block N] [--rpc URL]
 */
import { createPublicClient, http, type Address } from 'viem';
import { mainnet, avalanche, base } from 'viem/chains';
import { CHAINS } from '../src/config/chains';
import { getDeployment, getSpoke } from '../src/config/deployments';
import {
  buildSpokeMarkets,
  parseStage1,
  parseStage2,
  parseStage3,
  parseStage4,
  parseUserStage1,
  parseUserStage2,
  planStage1,
  planStage2,
  planStage3,
  planStage4,
  planUserStage1,
  planUserStage2,
  type SpokeContext,
  type UserContext
} from '../src/protocol/reads';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { CallResult } from '../src/protocol/types';

const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => (a.startsWith('--') ? [a.slice(2), arr[i + 1]] : [])).filter((x) => x.length));
const chainId = Number(args.chain ?? 1);
const must = <T>(v: T | undefined, msg: string): T => {
  if (v === undefined) throw new Error(msg);
  return v;
};
const dep = must(getDeployment(chainId), `unsupported chain ${chainId}`);
const spokeCfg = must(getSpoke(chainId, args.spoke ?? dep.spokes[0].address), `unknown spoke ${args.spoke}`);
const user = args.user as Address | undefined;
const chain = { 1: mainnet, 43114: avalanche, 8453: base }[chainId as 1 | 43114 | 8453];
const client = createPublicClient({ chain, transport: http(args.rpc ?? CHAINS[chainId as keyof typeof CHAINS].rpcs[0]) });

const API_URL = 'https://api.v4.aave.com/graphql';
async function gql(query: string, variables: Record<string, unknown>) {
  const res = await fetch(API_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }) });
  return res.json();
}

const json = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x), 2);

async function main() {
  const blockNumber = args.block ? BigInt(args.block) : await client.getBlockNumber();
  const mc = (contracts: ReturnType<typeof planStage1>) =>
    client.multicall({ contracts: contracts as never, allowFailure: true, blockNumber }) as unknown as Promise<CallResult[]>;

  const ctx: SpokeContext = {
    chainId,
    spoke: spokeCfg.address,
    oracle: spokeCfg.oracle,
    knownSymbols: Object.fromEntries(Object.entries(dep.assets).map(([a, m]) => [a, m.symbol]))
  };
  const r1 = await mc(planStage1(ctx));
  const s1 = parseStage1(r1);
  const count = s1.count;
  const r2 = await mc(planStage2(ctx, count));
  const s2 = parseStage2(r2, count);
  const r3 = await mc(planStage3(ctx, s2));
  const s3 = parseStage3(ctx, s2, r3);
  const r4 = await mc(planStage4(s2, s3));
  const ir = parseStage4(r4, count);
  const markets = buildSpokeMarkets(ctx, s1, s2, s3, ir);
  const block = await client.getBlock({ blockNumber });
  console.log(`block ${blockNumber} (${new Date(Number(block.timestamp) * 1000).toISOString()}), ${markets.length} reserves on ${spokeCfg.name}`);

  const fixture: Record<string, unknown> = {
    chainId,
    spoke: spokeCfg.address,
    spokeKey: spokeCfg.key,
    blockNumber,
    timestamp: block.timestamp,
    raw: { stage1: r1, stage2: r2, stage3: r3, stage4: r4 },
    markets
  };

  if (user) {
    const uctx: UserContext = { chainId, spoke: spokeCfg.address, user, nativeTokenGateway: dep.nativeTokenGateway };
    const u1 = await mc(planUserStage1(uctx, markets));
    const s1 = parseUserStage1(u1, markets.length);
    const u2 = await mc(planUserStage2(uctx, markets, s1));
    const positions = parseUserStage2(uctx, markets, s1, u2);
    fixture.user = user;
    fixture.rawUser = { stage1: u1, stage2: u2 };
    fixture.positions = positions;
    console.log(`user HF (contract): ${positions.account.healthFactor}, premium ${positions.account.riskPremium} bps`);
  }

  // API reference (best effort)
  try {
    const api = await gql(
      `query($chainId: ChainId!, $spoke: EvmAddress!, $user: EvmAddress!, $withUser: Boolean!) {
        reserves(request:{query:{spoke:{address:$spoke, chainId:$chainId}}}) {
          onChainId
          asset { underlying { address info { symbol } } }
          summary { supplyApy { value } borrowApy { value } supplied { amount { onChainValue } } borrowed { amount { onChainValue } } }
          settings { collateralFactor { value } collateralRisk { value } borrowable collateral }
        }
        userPositions(request:{user:$user, filter:{chainIds:[$chainId]}}) @include(if: $withUser) {
          spoke { address }
          healthFactor { current }
          riskPremium { current { value } }
          averageCollateralFactor { value }
          totalDebt { current { value } }
          totalCollateral { current { value } }
        }
      }`,
      { chainId, spoke: spokeCfg.address, user: user ?? '0x0000000000000000000000000000000000000000', withUser: !!user }
    );
    fixture.api = api;
    if (api.errors) console.log('API errors (schema may differ, fixture still written):', api.errors.map((e: { message: string }) => e.message).join(' | '));
  } catch (e) {
    console.log('API unreachable:', (e as Error).message);
  }

  mkdirSync('tests/fixtures', { recursive: true });
  const file = `tests/fixtures/${chainId}-${spokeCfg.key.toLowerCase()}-${blockNumber}.json`;
  writeFileSync(file, json(fixture));
  console.log(`written ${file}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
