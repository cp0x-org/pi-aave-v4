import type { Address } from 'viem';
import type {
  CallResult,
  DynamicReserveConfig,
  SpokeMarket,
  UserAccount,
  UserPositionRaw,
  UserReserve,
  UserSpokePositions
} from '../types';
import { premiumDebtRay } from '../math/account';
import { Call, ResultCursor, erc20Call, hubCall, spokeCall } from './calls';

export interface UserContext {
  chainId: number;
  spoke: Address;
  user: Address;
  nativeTokenGateway: Address;
}

// ---------- stage 1: account data + per-reserve position ----------
export function planUserStage1(ctx: UserContext, markets: SpokeMarket[]): Call[] {
  const calls: Call[] = [
    spokeCall(ctx.spoke, 'getUserAccountData', [ctx.user]),
    spokeCall(ctx.spoke, 'isPositionManager', [ctx.user, ctx.nativeTokenGateway])
  ];
  for (const m of markets) {
    const id = m.reserve.reserveId;
    calls.push(
      spokeCall(ctx.spoke, 'getUserPosition', [id, ctx.user]),
      spokeCall(ctx.spoke, 'getUserReserveStatus', [id, ctx.user]),
      spokeCall(ctx.spoke, 'getUserSuppliedAssets', [id, ctx.user]),
      spokeCall(ctx.spoke, 'getUserDebt', [id, ctx.user])
    );
  }
  return calls;
}

export interface UserStage1 {
  account: UserAccount;
  gatewayApproved: boolean;
  positions: UserPositionRaw[];
  status: { usingAsCollateral: boolean; borrowing: boolean }[];
  supplied: bigint[];
  drawnDebt: bigint[];
  premiumDebt: bigint[];
}

type RawAccount = {
  riskPremium: bigint;
  avgCollateralFactor: bigint;
  healthFactor: bigint;
  totalCollateralValue: bigint;
  totalDebtValueRay: bigint;
  activeCollateralCount: bigint;
  borrowCount: bigint;
};
type RawPosition = {
  drawnShares: bigint;
  premiumShares: bigint;
  premiumOffsetRay: bigint;
  suppliedShares: bigint;
  dynamicConfigKey: number;
};

export function parseUserStage1(results: CallResult[], count: number): UserStage1 {
  const c = new ResultCursor(results);
  const a = c.next<RawAccount>('getUserAccountData');
  const gatewayApproved = c.next<boolean>('isPositionManager');
  const out: UserStage1 = {
    account: {
      healthFactor: a.healthFactor,
      riskPremium: a.riskPremium,
      avgCollateralFactor: a.avgCollateralFactor,
      totalCollateralValue: a.totalCollateralValue,
      totalDebtValueRay: a.totalDebtValueRay,
      activeCollateralCount: a.activeCollateralCount,
      borrowCount: a.borrowCount
    },
    gatewayApproved,
    positions: [],
    status: [],
    supplied: [],
    drawnDebt: [],
    premiumDebt: []
  };
  for (let i = 0; i < count; i++) {
    const p = c.next<RawPosition>(`getUserPosition(${i})`);
    const [usingAsCollateral, borrowing] = c.next<readonly [boolean, boolean]>(`getUserReserveStatus(${i})`);
    const supplied = c.next<bigint>(`getUserSuppliedAssets(${i})`);
    const [drawnDebt, premiumDebt] = c.next<readonly [bigint, bigint]>(`getUserDebt(${i})`);
    out.positions.push({
      drawnShares: p.drawnShares,
      premiumShares: p.premiumShares,
      premiumOffsetRay: p.premiumOffsetRay,
      suppliedShares: p.suppliedShares,
      dynamicConfigKey: Number(p.dynamicConfigKey)
    });
    out.status.push({ usingAsCollateral, borrowing });
    out.supplied.push(supplied);
    out.drawnDebt.push(drawnDebt);
    out.premiumDebt.push(premiumDebt);
  }
  return out;
}

// ---------- stage 2: user dynamic config, collateral base, wallet balance/allowance ----------
export function planUserStage2(ctx: UserContext, markets: SpokeMarket[], s1: UserStage1): Call[] {
  const calls: Call[] = [];
  markets.forEach((m, i) => {
    const p = s1.positions[i];
    calls.push(
      spokeCall(ctx.spoke, 'getDynamicReserveConfig', [m.reserve.reserveId, p.dynamicConfigKey]),
      hubCall(m.reserve.hub, 'previewRemoveByShares', [m.reserve.assetId, p.suppliedShares]),
      erc20Call(m.reserve.underlying, 'balanceOf', [ctx.user]),
      erc20Call(m.reserve.underlying, 'allowance', [ctx.user, ctx.spoke])
    );
  });
  // Append the share reads so that existing captured multicall rows retain their layout.
  markets.forEach((m) => {
    calls.push(hubCall(m.reserve.hub, 'getAddedShares', [m.reserve.assetId]));
  });
  return calls;
}

type RawDynamic = { collateralFactor: number; maxLiquidationBonus: number; liquidationFee: number };

export function parseUserStage2(ctx: UserContext, markets: SpokeMarket[], s1: UserStage1, results: CallResult[]): UserSpokePositions {
  const c = new ResultCursor(results);
  const reserves: UserReserve[] = markets.map((m, i) => {
    const dyn = c.next<RawDynamic>(`getDynamicReserveConfig(user,${i})`);
    const collateralAssets = c.next<bigint>(`previewRemoveByShares(${i})`);
    const walletBalance = c.nextOr<bigint>(0n);
    const allowance = c.nextOr<bigint | undefined>(undefined);
    const p = s1.positions[i];
    const userDynamic: DynamicReserveConfig = {
      collateralFactor: BigInt(dyn.collateralFactor),
      maxLiquidationBonus: BigInt(dyn.maxLiquidationBonus),
      liquidationFee: BigInt(dyn.liquidationFee)
    };
    return {
      reserveId: m.reserve.reserveId,
      position: p,
      supplied: s1.supplied[i],
      collateralAssets,
      drawnDebt: s1.drawnDebt[i],
      premiumDebt: s1.premiumDebt[i],
      premiumDebtRay: premiumDebtRay(p.premiumShares, p.premiumOffsetRay, m.hub.drawnIndex),
      usingAsCollateral: s1.status[i].usingAsCollateral,
      borrowing: s1.status[i].borrowing,
      userDynamic,
      walletBalance,
      allowance: allowance ?? 0n,
      allowanceUnavailable: allowance === undefined
    };
  });
  // Archived fixtures have either no share suffix, only funded reserves, or the full set.
  // The live reader validates the full result count against its current call plan.
  if (c.remaining !== 0) {
    const target = c.remaining === reserves.length ? reserves : reserves.filter((r) => r.position.suppliedShares > 0n);
    if (c.remaining !== target.length) throw Error('Unexpected share result count');
    for (const r of target) r.hubAddedShares = c.next<bigint>('getAddedShares');
  }
  return { chainId: ctx.chainId, spoke: ctx.spoke, user: ctx.user, account: s1.account, reserves, gatewayApproved: s1.gatewayApproved };
}

/** True when the user has any supply or debt on the spoke. */
export const hasPosition = (p: UserSpokePositions) => p.reserves.some((r) => r.supplied > 0n || r.drawnDebt > 0n || r.premiumDebtRay > 0n);
