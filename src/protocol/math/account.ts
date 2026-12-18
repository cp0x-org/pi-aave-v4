import type { UserAccount } from '../types';
import { BPS, MAX_UINT256, RAY, bpsToWad, clamp0, divUp, fromRayUp, min, mulDivFloor, toValue } from './units';

/** Per-reserve inputs for the account computation (mirror of Spoke._processUserAccountData). */
export interface AccountReserveInput {
  reserveId: bigint;
  decimals: number;
  /** oracle price, 8 decimals */
  price: bigint;
  /** collateral base in asset units (hub.previewRemoveByShares(suppliedShares)) */
  collateralAssets: bigint;
  usingAsCollateral: boolean;
  /** BPS — from the dynamic config key applicable to the user */
  collateralFactor: bigint;
  /** BPS */
  collateralRisk: bigint;
  borrowing: boolean;
  drawnShares: bigint;
  /** RAY */
  drawnIndex: bigint;
  /** asset units × RAY */
  premiumDebtRay: bigint;
}

export interface AccountDerived extends UserAccount {
  /** Value units: Σ collateralValue × CF / BPS */
  borrowCapacityValue: bigint;
  /** Value units: capacity − debt (floored at 0) */
  borrowingPowerValue: bigint;
  /** Value units (rounded up from RAY) */
  totalDebtValue: bigint;
}

/**
 * Health factor, average collateral factor and risk premium exactly as the Spoke computes them.
 * HF = Σ(collateralValue_i × CF_i)[bps→wad] × RAY / totalDebtValueRay (floor); maxUint256 when no debt.
 */
export function computeAccount(inputs: AccountReserveInput[]): AccountDerived {
  let totalCollateralValue = 0n;
  let weightedCf = 0n; // Σ cf(bps) × value
  let totalDebtValueRay = 0n;
  let activeCollateralCount = 0n;
  let borrowCount = 0n;
  const collateralInfo: { risk: bigint; value: bigint }[] = [];

  for (const r of inputs) {
    if (r.usingAsCollateral && r.collateralFactor > 0n && r.collateralAssets > 0n) {
      const value = toValue(r.collateralAssets, r.decimals, r.price);
      totalCollateralValue += value;
      collateralInfo.push({ risk: r.collateralRisk, value });
      weightedCf += r.collateralFactor * value;
      activeCollateralCount += 1n;
    }
    if (r.borrowing) {
      const debtRay = r.drawnShares * r.drawnIndex + r.premiumDebtRay;
      totalDebtValueRay += toValue(debtRay, r.decimals, r.price);
      borrowCount += 1n;
    }
  }

  const healthFactor = totalDebtValueRay > 0n ? mulDivFloor(bpsToWad(weightedCf), RAY, totalDebtValueRay) : MAX_UINT256;
  const avgCollateralFactor = totalCollateralValue > 0n ? bpsToWad(weightedCf) / totalCollateralValue : 0n;

  // risk premium: cheapest collateral (lowest risk) covers the debt first; ties broken by larger value first
  collateralInfo.sort((a, b) => (a.risk === b.risk ? (b.value > a.value ? 1 : b.value < a.value ? -1 : 0) : a.risk < b.risk ? -1 : 1));
  const totalDebtValue = fromRayUp(totalDebtValueRay);
  let left = totalDebtValue;
  let premiumAcc = 0n;
  for (const c of collateralInfo) {
    if (left === 0n) break;
    const covered = min(c.value, left);
    premiumAcc += covered * c.risk;
    left -= covered;
  }
  const riskPremium = left < totalDebtValue ? divUp(premiumAcc, totalDebtValue - left) : 0n;

  const borrowCapacityValue = weightedCf / BPS;
  return {
    healthFactor,
    riskPremium,
    avgCollateralFactor,
    totalCollateralValue,
    totalDebtValueRay,
    activeCollateralCount,
    borrowCount,
    borrowCapacityValue,
    borrowingPowerValue: clamp0(borrowCapacityValue - totalDebtValue),
    totalDebtValue
  };
}

/** Total debt (asset units, rounded up) of one reserve position. */
export const reserveTotalDebt = (drawnShares: bigint, drawnIndex: bigint, premiumDebtRay: bigint): bigint =>
  fromRayUp(drawnShares * drawnIndex) + fromRayUp(premiumDebtRay);

/** Premium debt (asset units × RAY) = premiumShares × drawnIndex − premiumOffsetRay (Premium.calculatePremiumRay). */
export const premiumDebtRay = (premiumShares: bigint, premiumOffsetRay: bigint, drawnIndex: bigint): bigint =>
  clamp0(premiumShares * drawnIndex - premiumOffsetRay);

/** Liquidation penalty range [min, max] in BPS above 100% (LiquidationLogic.calculateLiquidationBonus). */
export function liquidationPenaltyRange(maxLiquidationBonus: bigint, liquidationBonusFactor: bigint): { min: bigint; max: bigint } {
  if (maxLiquidationBonus <= BPS) return { min: 0n, max: 0n };
  const max = maxLiquidationBonus - BPS;
  const min = (max * liquidationBonusFactor) / BPS;
  return { min, max };
}
