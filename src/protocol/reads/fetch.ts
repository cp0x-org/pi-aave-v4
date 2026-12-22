import type { Address } from 'viem';
import type { CallResult, SpokeMarket, UserSpokePositions } from '../types';
import type { Call } from './calls';
import {
  buildSpokeMarkets,
  parseStage1,
  parseStage2,
  parseStage3,
  parseStage4,
  planStage1,
  planStage2,
  planStage3,
  planStage4,
  type SpokeContext
} from './spokeMarkets';
import { parseUserStage1, parseUserStage2, planUserStage1, planUserStage2, type UserContext } from './userPositions';

/** Minimal multicall client (viem PublicClient satisfies it). */
export interface MulticallClient {
  multicall(args: { contracts: readonly Call[]; allowFailure: true; blockNumber?: bigint }): Promise<readonly unknown[]>;
}

const mc = async (client: MulticallClient, contracts: Call[], blockNumber?: bigint): Promise<CallResult[]> =>
  contracts.length === 0 ? [] : ((await client.multicall({ contracts, allowFailure: true, blockNumber })) as CallResult[]);

/** Reads every reserve of a spoke in 4 multicall rounds. */
export async function fetchSpokeMarkets(client: MulticallClient, ctx: SpokeContext, blockNumber?: bigint): Promise<SpokeMarket[]> {
  const s1 = parseStage1(await mc(client, planStage1(ctx), blockNumber));
  if (s1.count === 0) return [];
  const s2 = parseStage2(await mc(client, planStage2(ctx, s1.count), blockNumber), s1.count);
  const s3 = parseStage3(ctx, s2, await mc(client, planStage3(ctx, s2), blockNumber));
  const ir = parseStage4(await mc(client, planStage4(s2, s3), blockNumber), s1.count);
  return buildSpokeMarkets(ctx, s1, s2, s3, ir);
}

/** Reads the user's positions on a spoke (2 multicall rounds). */
export async function fetchUserPositions(
  client: MulticallClient,
  ctx: UserContext,
  markets: SpokeMarket[],
  blockNumber?: bigint
): Promise<UserSpokePositions> {
  const s1 = parseUserStage1(await mc(client, planUserStage1(ctx, markets), blockNumber), markets.length);
  const calls = planUserStage2(ctx, markets, s1);
  const results = await mc(client, calls, blockNumber);
  if (results.length !== calls.length) throw Error('Incomplete position multicall');
  return parseUserStage2(ctx, markets, s1, results);
}

export type { Address };
