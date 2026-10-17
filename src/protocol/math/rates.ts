import type { InterestRateData } from '../types';
import { BPS, RAY, SECONDS_PER_YEAR, bpsToRay, percentMulDown, rayDivDown, rayDivUp, rayMulDown, rayMulUp, rayToNumber } from './units';

/**
 * Exact mirror of AssetInterestRateStrategy.calculateInterestRate (RAY per year).
 * usage = drawn / (liquidity + drawn + swept)
 */
export function calculateInterestRate(ir: InterestRateData, liquidity: bigint, drawn: bigint, swept: bigint): bigint {
  let rate = bpsToRay(ir.baseDrawnRate);
  if (drawn === 0n) return rate;
  const usage = rayDivUp(drawn, liquidity + drawn + swept);
  const optimal = bpsToRay(ir.optimalUsageRatio);
  if (usage <= optimal) {
    rate += rayDivUp(rayMulUp(bpsToRay(ir.rateGrowthBeforeOptimal), usage), optimal);
  } else {
    rate += bpsToRay(ir.rateGrowthBeforeOptimal) + rayDivUp(rayMulUp(bpsToRay(ir.rateGrowthAfterOptimal), usage - optimal), RAY - optimal);
  }
  return rate;
}

/** Interest rate for an arbitrary usage ratio (RAY), used to draw the rate curve. */
export function rateAtUsage(ir: InterestRateData, usageRay: bigint): bigint {
  let rate = bpsToRay(ir.baseDrawnRate);
  if (usageRay === 0n) return rate;
  const optimal = bpsToRay(ir.optimalUsageRatio);
  if (usageRay <= optimal) {
    rate += rayDivUp(rayMulUp(bpsToRay(ir.rateGrowthBeforeOptimal), usageRay), optimal);
  } else {
    rate +=
      bpsToRay(ir.rateGrowthBeforeOptimal) + rayDivUp(rayMulUp(bpsToRay(ir.rateGrowthAfterOptimal), usageRay - optimal), RAY - optimal);
  }
  return rate;
}

/** drawn / (liquidity + drawn + swept) in RAY; 0 when nothing is drawn. */
export const utilizationRay = (liquidity: bigint, drawn: bigint, swept: bigint): bigint =>
  drawn === 0n ? 0n : rayDivDown(drawn, liquidity + drawn + swept);

/** Borrow rate paid by a user = base drawn rate × (1 + riskPremium). RAY. */
export const userBorrowRateRay = (drawnRateRay: bigint, riskPremiumBps: bigint): bigint => (drawnRateRay * (BPS + riskPremiumBps)) / BPS;

/**
 * Supply rate (RAY, per year) earned by hub suppliers.
 * Interest accrued per year = drawnRate × (drawnShares + premiumShares) × drawnIndex (linear accrual),
 * minus the liquidity fee; distributed over totalAdded assets.
 */
export function supplyRateRay(params: {
  drawnRate: bigint;
  drawnIndex: bigint;
  drawnShares: bigint;
  premiumShares: bigint;
  liquidityFee: bigint;
  totalAdded: bigint;
}): bigint {
  const { drawnRate, drawnIndex, drawnShares, premiumShares, liquidityFee, totalAdded } = params;
  if (totalAdded === 0n) return 0n;
  const owedPrincipal = rayMulDown(drawnShares + premiumShares, drawnIndex); // asset units
  const interestPerYearRay = rayMulDown(owedPrincipal, drawnRate); // asset units (already /RAY → units)
  const afterFee = percentMulDown(interestPerYearRay, BPS - liquidityFee);
  return rayDivDown(afterFee, totalAdded);
}

/** Linear APR (RAY) → compounded APY (per-second compounding), returned as a JS number (0.0523 = 5.23%). */
export function aprToApy(aprRay: bigint): number {
  const apr = rayToNumber(aprRay);
  const n = Number(SECONDS_PER_YEAR);
  return Math.pow(1 + apr / n, n) - 1;
}

/** Linear APR as a JS number. Aave V4 hub interest accrues linearly between updates. */
export const aprToNumber = (aprRay: bigint): number => rayToNumber(aprRay);

/** Points of the borrow-rate curve for charting: usage 0..1 (number) → rate (number). */
export function rateCurve(ir: InterestRateData, points = 100): { usage: number; rate: number }[] {
  const out: { usage: number; rate: number }[] = [];
  for (let i = 0; i <= points; i++) {
    const usageRay = (RAY * BigInt(i)) / BigInt(points);
    out.push({ usage: i / points, rate: rayToNumber(rateAtUsage(ir, usageRay)) });
  }
  // make sure the kink is included exactly
  const kink = Number(ir.optimalUsageRatio) / 1e4;
  if (!out.some((p) => p.usage === kink)) {
    out.push({ usage: kink, rate: rayToNumber(rateAtUsage(ir, bpsToRay(ir.optimalUsageRatio))) });
    out.sort((a, b) => a.usage - b.usage);
  }
  return out;
}
