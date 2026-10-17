import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { CallResult, SpokeMarket, UserSpokePositions } from '../src/protocol/types';
import {
  buildSpokeMarkets,
  parseStage1,
  parseStage2,
  parseStage3,
  parseStage4,
  parseUserStage1,
  parseUserStage2,
  type SpokeContext,
  type UserContext
} from '../src/protocol/reads';
import { computeAccount } from '../src/protocol/math/account';
import { accountInputs, simulate } from '../src/protocol/math/simulate';
import { aprToApy, calculateInterestRate } from '../src/protocol/math/rates';
import { MAX_UINT256, RAY, WAD } from '../src/protocol/math/units';
import { getDeployment } from '../src/config/deployments';

// JSON fixtures store bigint as decimal strings; revive anything that looks like one on known numeric paths.
const BIGINT_KEYS = new Set([
  'reserveId', 'assetId', 'collateralRisk', 'collateralFactor', 'maxLiquidationBonus', 'liquidationFee', 'optimalUsageRatio', 'baseDrawnRate',
  'rateGrowthBeforeOptimal', 'rateGrowthAfterOptimal', 'drawnRate', 'drawnIndex', 'liquidity', 'swept', 'totalAdded', 'drawnShares', 'premiumShares',
  'totalDrawn', 'totalPremium', 'liquidityFee', 'addCap', 'drawCap', 'addedAssets', 'drawn', 'premium', 'price', 'totalSupplied', 'utilizationRay',
  'borrowAprRay', 'supplyAprRay', 'availableLiquidity', 'supplyCapRemaining', 'borrowCapRemaining', 'premiumOffsetRay', 'suppliedShares', 'supplied',
  'collateralAssets', 'drawnDebt', 'premiumDebtRay', 'walletBalance', 'allowance', 'healthFactor', 'riskPremium', 'avgCollateralFactor',
  'totalCollateralValue', 'totalDebtValueRay', 'activeCollateralCount', 'borrowCount', 'blockNumber', 'timestamp'
]);
const revive = (key: string, value: unknown) => (BIGINT_KEYS.has(key) && typeof value === 'string' && /^-?\d+$/.test(value) ? BigInt(value) : value);

// Raw multicall results: viem returns bigint for uint256; the capture script serialised them as strings. Re-hydrate
// numbers inside raw results generically (every all-digit string ≥ 2^31 or any digit string in raw stage arrays).
const reviveRaw = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(reviveRaw);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, reviveRaw(v)]));
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value);
  return value;
};

const fixturesDir = join(__dirname, 'fixtures');
const files = readdirSync(fixturesDir).filter((f) => f.endsWith('.json'));

interface Fixture {
  chainId: number;
  spoke: `0x${string}`;
  blockNumber: bigint;
  raw: { stage1: CallResult[]; stage2: CallResult[]; stage3: CallResult[]; stage4: CallResult[] };
  markets: SpokeMarket[];
  user?: `0x${string}`;
  rawUser?: { stage1: CallResult[]; stage2: CallResult[] };
  positions?: UserSpokePositions;
  api?: { data?: Record<string, unknown>; errors?: unknown[] };
}

describe.each(files)('fixture %s', (file) => {
  const fx = JSON.parse(readFileSync(join(fixturesDir, file), 'utf8'), revive) as Fixture;
  const dep = getDeployment(fx.chainId)!;
  const spokeCfg = dep.spokes.find((s) => s.address.toLowerCase() === fx.spoke.toLowerCase())!;
  const ctx: SpokeContext = {
    chainId: fx.chainId,
    spoke: spokeCfg.address,
    oracle: spokeCfg.oracle,
    knownSymbols: Object.fromEntries(Object.entries(dep.assets).map(([a, m]) => [a, m.symbol]))
  };

  // Re-parse raw multicall results through the production parsers (raw numbers → bigint).
  const raw = reviveRaw(fx.raw) as Fixture['raw'];
  const s1 = parseStage1(raw.stage1);
  const count = s1.count;
  const s2 = parseStage2(raw.stage2, count);
  const s3 = parseStage3(ctx, s2, raw.stage3);
  const ir = parseStage4(raw.stage4, count);
  const markets = buildSpokeMarkets(ctx, s1, s2, s3, ir);

  it('parses the same markets as captured', () => {
    expect(markets.length).toBe(fx.markets.length);
    markets.forEach((m, i) => {
      expect(m.symbol).toBe(fx.markets[i].symbol);
      expect(m.price).toBe(fx.markets[i].price);
      expect(m.borrowAprRay).toBe(fx.markets[i].borrowAprRay);
      expect(m.reserve.underlying.toLowerCase()).toBe(fx.markets[i].reserve.underlying.toLowerCase());
    });
  });

  it('recomputes the hub drawn rate from IR data (matches stored drawnRate for freshly accrued assets)', () => {
    for (const m of markets) {
      if (!m.hub.irData) continue;
      const rate = calculateInterestRate(m.hub.irData, m.hub.liquidity, m.hub.totalDrawn, m.hub.swept);
      // stored rate is from the last hub interaction; allow tiny drift from interest accrued since then
      const diff = rate > m.hub.drawnRate ? rate - m.hub.drawnRate : m.hub.drawnRate - rate;
      const tolerance = m.hub.drawnRate / 1000n + 1n; // 0.1%
      expect(diff <= tolerance, `${m.symbol}: recomputed ${rate} vs stored ${m.hub.drawnRate}`).toBe(true);
    }
  });

  it('derives sane market metrics', () => {
    for (const m of markets) {
      expect(m.utilizationRay).toBeLessThanOrEqual(RAY);
      expect(m.supplyAprRay).toBeLessThanOrEqual(m.borrowAprRay);
      expect(m.availableLiquidity).toBeLessThanOrEqual(m.hub.liquidity);
      if (m.line.addCap !== null) expect(m.supplyCapRemaining).not.toBeNull();
    }
  });

  if (fx.user && fx.rawUser && fx.positions) {
    const uctx: UserContext = { chainId: fx.chainId, spoke: spokeCfg.address, user: fx.user, nativeTokenGateway: dep.nativeTokenGateway };
    const rawUser = reviveRaw(fx.rawUser) as NonNullable<Fixture['rawUser']>;
    const u1 = parseUserStage1(rawUser.stage1, count);
    const positions = parseUserStage2(uctx, markets, u1, rawUser.stage2);

    it('computeAccount matches Spoke.getUserAccountData exactly', () => {
      const acc = computeAccount(accountInputs(markets, positions));
      const onchain = positions.account;
      expect(acc.totalCollateralValue).toBe(onchain.totalCollateralValue);
      expect(acc.totalDebtValueRay).toBe(onchain.totalDebtValueRay);
      expect(acc.healthFactor).toBe(onchain.healthFactor);
      expect(acc.avgCollateralFactor).toBe(onchain.avgCollateralFactor);
      expect(acc.riskPremium).toBe(onchain.riskPremium);
      expect(acc.activeCollateralCount).toBe(onchain.activeCollateralCount);
      expect(acc.borrowCount).toBe(onchain.borrowCount);
    });

    it('simulation moves HF in the expected direction', () => {
      const borrowed = positions.reserves.find((r) => r.borrowing);
      const collateral = positions.reserves.find((r) => r.usingAsCollateral && r.collateralAssets > 0n);
      if (!borrowed || !collateral) return;
      const m = markets.find((x) => x.reserve.reserveId === borrowed.reserveId)!;
      const more = simulate(markets, positions, { type: 'borrow', reserveId: borrowed.reserveId, amount: 10n ** BigInt(m.reserve.decimals) });
      expect(more.after.healthFactor).toBeLessThan(more.before.healthFactor);
      const repayAll = simulate(markets, positions, { type: 'repay', reserveId: borrowed.reserveId, amount: MAX_UINT256 / 10n ** 27n });
      if (positions.account.borrowCount === 1n) expect(repayAll.after.healthFactor).toBe(MAX_UINT256);
      const addColl = simulate(markets, positions, { type: 'supply', reserveId: collateral.reserveId, amount: collateral.collateralAssets });
      expect(addColl.after.healthFactor).toBeGreaterThan(addColl.before.healthFactor);
      const disable = simulate(markets, positions, { type: 'collateral', reserveId: collateral.reserveId, enable: false });
      expect(disable.after.healthFactor).toBeLessThan(disable.before.healthFactor);
      expect(more.before.healthFactor).toBeGreaterThan(WAD);
    });
  }
});

// ---- API as a test oracle (the interface never calls it at runtime) ----
interface ApiReserve {
  onChainId: string;
  asset: { underlying: { address: string; info: { symbol: string } } };
  summary: { supplyApy: { value: string }; borrowApy: { value: string } };
}
interface ApiUserPosition {
  spoke: { address: string };
  healthFactor: { current: string | null };
  riskPremium: { current: { value: string } | null } | null;
  averageCollateralFactor: { value: string } | null;
}

describe.each(files)('fixture %s vs Aave API', (file) => {
  const fx = JSON.parse(readFileSync(join(fixturesDir, file), 'utf8'), revive) as Fixture;
  const data = fx.api?.data as { reserves?: ApiReserve[]; userPositions?: ApiUserPosition[] } | undefined;
  if (!data?.reserves?.length) return;

  it('per-second compounded APY of our linear APR matches API supplyApy/borrowApy (within live drift)', () => {
    for (const r of data.reserves!) {
      const m = fx.markets.find((x) => x.reserve.reserveId === BigInt(r.onChainId))!;
      const apiSupply = Number(r.summary.supplyApy.value);
      const apiBorrow = Number(r.summary.borrowApy.value);
      const ourSupply = aprToApy(m.supplyAprRay);
      const ourBorrow = aprToApy(m.borrowAprRay);
      // The API reflects the live block while the fixture is pinned; allow 2% relative drift (absolute 1e-5 near zero).
      const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-5, 0.02 * Math.max(Math.abs(a), Math.abs(b)));
      expect(close(ourBorrow, apiBorrow), `${m.symbol} borrow: ours ${ourBorrow} api ${apiBorrow}`).toBe(true);
      expect(close(ourSupply, apiSupply), `${m.symbol} supply: ours ${ourSupply} api ${apiSupply}`).toBe(true);
    }
  });

  if (fx.positions && data.userPositions?.length) {
    it('health factor matches the API user position (within live drift)', () => {
      const pos = data.userPositions!.find((p) => p.spoke.address.toLowerCase() === fx.spoke.toLowerCase());
      if (!pos?.healthFactor.current) return;
      const apiHf = Number(pos.healthFactor.current);
      const ourHf = Number(fx.positions!.account.healthFactor / 10n ** 12n) / 1e6;
      expect(Math.abs(apiHf - ourHf) / apiHf).toBeLessThan(0.01);
    });
  }
});
