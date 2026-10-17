import type { Address } from 'viem';
import type {
  CallResult,
  DynamicReserveConfig,
  HubAssetState,
  InterestRateData,
  LiquidationConfig,
  Reserve,
  ReserveConfig,
  SpokeLine,
  SpokeMarket
} from '../types';
import { calculateInterestRate, supplyRateRay, utilizationRay } from '../math/rates';
import { capToUnits, min } from '../math/units';
import { Call, ResultCursor, erc20Call, hubCall, irCall, oracleCall, spokeCall } from './calls';

export interface SpokeContext {
  chainId: number;
  spoke: Address;
  oracle: Address;
  /** underlying (lowercase) → symbol, from the address book; unknown assets fall back to on-chain symbol() */
  knownSymbols: Record<string, string>;
}

// ---------- stage 1: reserve count ----------
export const planStage1 = (ctx: SpokeContext): Call[] => [
  spokeCall(ctx.spoke, 'getReserveCount'),
  spokeCall(ctx.spoke, 'getLiquidationConfig')
];

export interface Stage1 {
  count: number;
  liquidation: LiquidationConfig;
}

type RawLiquidationConfig = { targetHealthFactor: bigint; healthFactorForMaxBonus: bigint; liquidationBonusFactor: number };

export function parseStage1(results: CallResult[]): Stage1 {
  const c = new ResultCursor(results);
  const count = Number(c.next<bigint>('getReserveCount'));
  const lc = c.next<RawLiquidationConfig>('getLiquidationConfig');
  return {
    count,
    liquidation: {
      targetHealthFactor: BigInt(lc.targetHealthFactor),
      healthFactorForMaxBonus: BigInt(lc.healthFactorForMaxBonus),
      liquidationBonusFactor: BigInt(lc.liquidationBonusFactor)
    }
  };
}

// ---------- stage 2: reserves ----------
export interface Stage2 {
  reserves: Reserve[];
  configs: ReserveConfig[];
  totalSupplied: bigint[];
  totalDrawn: bigint[];
  totalPremium: bigint[];
}

export function planStage2(ctx: SpokeContext, count: number): Call[] {
  const calls: Call[] = [];
  for (let i = 0; i < count; i++) {
    const id = BigInt(i);
    calls.push(
      spokeCall(ctx.spoke, 'getReserve', [id]),
      spokeCall(ctx.spoke, 'getReserveConfig', [id]),
      spokeCall(ctx.spoke, 'getReserveSuppliedAssets', [id]),
      spokeCall(ctx.spoke, 'getReserveDebt', [id])
    );
  }
  return calls;
}

type RawReserve = {
  underlying: Address;
  hub: Address;
  assetId: number;
  decimals: number;
  collateralRisk: number;
  flags: unknown;
  dynamicConfigKey: number;
};
type RawReserveConfig = { collateralRisk: number; paused: boolean; frozen: boolean; borrowable: boolean; receiveSharesEnabled: boolean };

export function parseStage2(results: CallResult[], count: number): Stage2 {
  const c = new ResultCursor(results);
  const out: Stage2 = { reserves: [], configs: [], totalSupplied: [], totalDrawn: [], totalPremium: [] };
  for (let i = 0; i < count; i++) {
    const r = c.next<RawReserve>(`getReserve(${i})`);
    const cfg = c.next<RawReserveConfig>(`getReserveConfig(${i})`);
    const supplied = c.next<bigint>(`getReserveSuppliedAssets(${i})`);
    const [drawn, premium] = c.next<readonly [bigint, bigint]>(`getReserveDebt(${i})`);
    out.reserves.push({
      reserveId: BigInt(i),
      underlying: r.underlying,
      hub: r.hub,
      assetId: BigInt(r.assetId),
      decimals: Number(r.decimals),
      collateralRisk: BigInt(r.collateralRisk),
      dynamicConfigKey: Number(r.dynamicConfigKey)
    });
    out.configs.push({
      collateralRisk: BigInt(cfg.collateralRisk),
      paused: cfg.paused,
      frozen: cfg.frozen,
      borrowable: cfg.borrowable,
      receiveSharesEnabled: cfg.receiveSharesEnabled
    });
    out.totalSupplied.push(supplied);
    out.totalDrawn.push(drawn);
    out.totalPremium.push(premium);
  }
  return out;
}

// ---------- stage 3: prices, dynamic config, hub state, spoke line, (symbol) ----------
const HUB_CALLS_PER_RESERVE = 11;

export function planStage3(ctx: SpokeContext, s2: Stage2): Call[] {
  const calls: Call[] = [oracleCall(ctx.oracle, 'getReservesPrices', [s2.reserves.map((r) => r.reserveId)])];
  for (const r of s2.reserves) {
    calls.push(
      spokeCall(ctx.spoke, 'getDynamicReserveConfig', [r.reserveId, r.dynamicConfigKey]),
      hubCall(r.hub, 'getAssetDrawnRate', [r.assetId]),
      hubCall(r.hub, 'getAssetDrawnIndex', [r.assetId]),
      hubCall(r.hub, 'getAssetLiquidity', [r.assetId]),
      hubCall(r.hub, 'getAssetSwept', [r.assetId]),
      hubCall(r.hub, 'getAssetConfig', [r.assetId]),
      hubCall(r.hub, 'getAddedAssets', [r.assetId]),
      hubCall(r.hub, 'getAssetDrawnShares', [r.assetId]),
      hubCall(r.hub, 'getAssetPremiumData', [r.assetId]),
      hubCall(r.hub, 'getAssetOwed', [r.assetId]),
      hubCall(r.hub, 'getSpokeConfig', [r.assetId, ctx.spoke]),
      hubCall(r.hub, 'getSpokeAddedAssets', [r.assetId, ctx.spoke]),
      hubCall(r.hub, 'getSpokeOwed', [r.assetId, ctx.spoke])
    );
    if (!ctx.knownSymbols[r.underlying.toLowerCase()]) calls.push(erc20Call(r.underlying, 'symbol'));
  }
  return calls;
}

export interface Stage3 {
  prices: bigint[];
  dynamics: DynamicReserveConfig[];
  hubs: Omit<HubAssetState, 'irData'>[];
  lines: SpokeLine[];
  symbols: string[];
}

type RawDynamic = { collateralFactor: number; maxLiquidationBonus: number; liquidationFee: number };
type RawAssetConfig = { feeReceiver: Address; liquidityFee: number; irStrategy: Address; reinvestmentController: Address };
type RawSpokeConfig = { addCap: bigint; drawCap: bigint; riskPremiumThreshold: number; active: boolean; halted: boolean };

export function parseStage3(ctx: SpokeContext, s2: Stage2, results: CallResult[]): Stage3 {
  const c = new ResultCursor(results);
  const prices = [...c.next<readonly bigint[]>('getReservesPrices')];
  const out: Stage3 = { prices, dynamics: [], hubs: [], lines: [], symbols: [] };
  for (const r of s2.reserves) {
    const dyn = c.next<RawDynamic>(`getDynamicReserveConfig(${r.reserveId})`);
    const drawnRate = c.next<bigint>('getAssetDrawnRate');
    const drawnIndex = c.next<bigint>('getAssetDrawnIndex');
    const liquidity = c.next<bigint>('getAssetLiquidity');
    const swept = c.next<bigint>('getAssetSwept');
    const cfg = c.next<RawAssetConfig>('getAssetConfig');
    const totalAdded = c.next<bigint>('getAddedAssets');
    const drawnShares = c.next<bigint>('getAssetDrawnShares');
    const [premiumShares] = c.next<readonly [bigint, bigint]>('getAssetPremiumData');
    const [totalDrawn, totalPremium] = c.next<readonly [bigint, bigint]>('getAssetOwed');
    const sc = c.next<RawSpokeConfig>('getSpokeConfig');
    const addedAssets = c.next<bigint>('getSpokeAddedAssets');
    const [lineDrawn, linePremium] = c.next<readonly [bigint, bigint]>('getSpokeOwed');
    const known = ctx.knownSymbols[r.underlying.toLowerCase()];
    const symbol = known ?? c.nextOr<string>(`${r.underlying.slice(0, 6)}…`);
    void HUB_CALLS_PER_RESERVE;

    out.dynamics.push({
      collateralFactor: BigInt(dyn.collateralFactor),
      maxLiquidationBonus: BigInt(dyn.maxLiquidationBonus),
      liquidationFee: BigInt(dyn.liquidationFee)
    });
    out.hubs.push({
      drawnRate,
      drawnIndex,
      liquidity,
      swept,
      totalAdded,
      drawnShares,
      premiumShares,
      totalDrawn,
      totalPremium,
      liquidityFee: BigInt(cfg.liquidityFee),
      irStrategy: cfg.irStrategy
    });
    out.lines.push({
      addCap: capToUnits(BigInt(sc.addCap), r.decimals),
      drawCap: capToUnits(BigInt(sc.drawCap), r.decimals),
      addedAssets,
      drawn: lineDrawn,
      premium: linePremium,
      active: sc.active,
      halted: sc.halted
    });
    out.symbols.push(symbol);
  }
  return out;
}

// ---------- stage 4: interest rate data ----------
export const planStage4 = (s2: Stage2, s3: Stage3): Call[] =>
  s2.reserves.map((r, i) => irCall(s3.hubs[i].irStrategy, 'getInterestRateData', [r.assetId]));

type RawIr = { optimalUsageRatio: number; baseDrawnRate: number; rateGrowthBeforeOptimal: number; rateGrowthAfterOptimal: number };

export function parseStage4(results: CallResult[], count: number): (InterestRateData | null)[] {
  const c = new ResultCursor(results);
  const out: (InterestRateData | null)[] = [];
  for (let i = 0; i < count; i++) {
    const ir = c.nextOr<RawIr | null>(null);
    out.push(
      ir
        ? {
            optimalUsageRatio: BigInt(ir.optimalUsageRatio),
            baseDrawnRate: BigInt(ir.baseDrawnRate),
            rateGrowthBeforeOptimal: BigInt(ir.rateGrowthBeforeOptimal),
            rateGrowthAfterOptimal: BigInt(ir.rateGrowthAfterOptimal)
          }
        : null
    );
  }
  return out;
}

// ---------- assemble ----------
export function buildSpokeMarkets(
  ctx: SpokeContext,
  s1: Stage1,
  s2: Stage2,
  s3: Stage3,
  irData: (InterestRateData | null)[]
): SpokeMarket[] {
  return s2.reserves.map((reserve, i) => {
    const hub: HubAssetState = { ...s3.hubs[i], irData: irData[i] };
    const line = s3.lines[i];
    const utilization = utilizationRay(hub.liquidity, hub.totalDrawn, hub.swept);
    // the stored drawnRate is updated on every hub action; recompute from IR data for a fresh value when available
    const borrowAprRay = hub.irData ? calculateInterestRate(hub.irData, hub.liquidity, hub.totalDrawn, hub.swept) : hub.drawnRate;
    const supplyAprRay = supplyRateRay({
      drawnRate: borrowAprRay,
      drawnIndex: hub.drawnIndex,
      drawnShares: hub.drawnShares,
      premiumShares: hub.premiumShares,
      liquidityFee: hub.liquidityFee,
      totalAdded: hub.totalAdded
    });
    const lineOwed = line.drawn + line.premium;
    const borrowCapRemaining = line.drawCap === null ? null : line.drawCap > lineOwed ? line.drawCap - lineOwed : 0n;
    const supplyCapRemaining = line.addCap === null ? null : line.addCap > line.addedAssets ? line.addCap - line.addedAssets : 0n;
    const availableLiquidity = borrowCapRemaining === null ? hub.liquidity : min(hub.liquidity, borrowCapRemaining);
    return {
      chainId: ctx.chainId,
      spoke: ctx.spoke,
      liquidation: s1.liquidation,
      reserve,
      config: s2.configs[i],
      dynamic: s3.dynamics[i],
      hub,
      line,
      price: s3.prices[i],
      symbol: s3.symbols[i],
      canSupply: line.addCap !== 0n && !s2.configs[i].paused,
      totalSupplied: s2.totalSupplied[i],
      totalDrawn: s2.totalDrawn[i],
      totalPremium: s2.totalPremium[i],
      utilizationRay: utilization,
      borrowAprRay,
      supplyAprRay,
      availableLiquidity,
      supplyCapRemaining,
      borrowCapRemaining
    };
  });
}
