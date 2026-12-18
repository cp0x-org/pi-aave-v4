import type { SpokeMarket, UserSpokePositions } from '../types';
import { computeAccount, type AccountDerived, type AccountReserveInput } from './account';
import { divUp, fromRayUp, rayDivDown, rayDivUp, RAY, clamp0 } from './units';

export type ActionType = 'supply' | 'withdraw' | 'borrow' | 'repay' | 'collateral';

export interface SimAction {
  type: ActionType;
  reserveId: bigint;
  /** asset units; ignored for 'collateral' */
  amount?: bigint;
  /** Collateral switch, or activation in the same native supply call. */
  enable?: boolean;
}

// Hub SharesMath.sol includes virtual balances in both conversion directions.
const VIRTUAL = 1_000_000n;
export function remainingCollateral(assets: bigint, shares: bigint, owned: bigint, amount: bigint): bigint {
  const burned = divUp(amount * (shares + VIRTUAL), assets + VIRTUAL);
  if (burned >= owned || burned > shares || amount > assets) return 0n;
  return ((owned - burned) * (assets + VIRTUAL - amount)) / (shares + VIRTUAL - burned);
}

export function repayment(drawnShares: bigint, index: bigint, premiumRay: bigint, amount: bigint) {
  const premium = fromRayUp(premiumRay);
  const paid = clamp0(amount - premium);
  const burned = rayDivDown(paid, index);
  const remainder = clamp0(drawnShares - burned);
  return {
    drawnShares: remainder,
    premiumDebtRay: clamp0(premiumRay - amount * RAY),
    ineffective: paid > 0n && burned === 0n && drawnShares > 0n,
    minimumPrincipal: fromRayUp(index),
    premium
  };
}

/** Builds account inputs for the user on a spoke. `useCurrentDynamic` applies the reserve's current CF instead of the user's snapshot. */
export function accountInputs(markets: SpokeMarket[], positions: UserSpokePositions, useCurrentDynamic = false): AccountReserveInput[] {
  return positions.reserves.map((ur) => {
    const m = markets.find((x) => x.reserve.reserveId === ur.reserveId);
    if (!m) throw new Error(`market ${ur.reserveId} not found`);
    return {
      reserveId: ur.reserveId,
      decimals: m.reserve.decimals,
      price: m.price,
      collateralAssets: ur.collateralAssets,
      usingAsCollateral: ur.usingAsCollateral,
      collateralFactor: useCurrentDynamic ? m.dynamic.collateralFactor : ur.userDynamic.collateralFactor,
      collateralRisk: m.reserve.collateralRisk,
      borrowing: ur.borrowing,
      drawnShares: ur.position.drawnShares,
      drawnIndex: m.hub.drawnIndex,
      premiumDebtRay: ur.premiumDebtRay
    };
  });
}

export interface Simulation {
  before: AccountDerived;
  after: AccountDerived;
}

/**
 * Simulates the account state after an action. Debt is tracked in drawn shares and the unrounded premium.
 */
export function simulate(markets: SpokeMarket[], positions: UserSpokePositions, action: SimAction): Simulation {
  const before = computeAccount(accountInputs(markets, positions));
  const current = positions.reserves.find((r) => r.reserveId === action.reserveId);
  const riskIncreasing =
    action.type === 'borrow' ||
    (action.type === 'withdraw' && !!current?.usingAsCollateral) ||
    (action.type === 'collateral' && !action.enable);
  const inputs = accountInputs(markets, positions, riskIncreasing);
  const m = markets.find((x) => x.reserve.reserveId === action.reserveId);
  if (!m) throw new Error(`market ${action.reserveId} not found`);
  let row = inputs.find((r) => r.reserveId === action.reserveId);
  if (!row) {
    row = {
      reserveId: action.reserveId,
      decimals: m.reserve.decimals,
      price: m.price,
      collateralAssets: 0n,
      usingAsCollateral: false,
      collateralFactor: m.dynamic.collateralFactor,
      collateralRisk: m.reserve.collateralRisk,
      borrowing: false,
      drawnShares: 0n,
      drawnIndex: m.hub.drawnIndex,
      premiumDebtRay: 0n
    };
    inputs.push(row);
  }
  const amount = action.amount ?? 0n;

  switch (action.type) {
    case 'supply':
      if (current?.hubAddedShares !== undefined) {
        const shares = current.hubAddedShares + VIRTUAL;
        const assets = m.hub.totalAdded + VIRTUAL;
        const minted = (amount * shares) / assets;
        row.collateralAssets = ((current.position.suppliedShares + minted) * (assets + amount)) / (shares + minted);
      } else {
        row.collateralAssets += amount;
      }
      if (action.enable) {
        row.usingAsCollateral = true;
        row.collateralFactor = m.dynamic.collateralFactor;
      }
      break;
    case 'withdraw': {
      row.collateralAssets =
        current?.hubAddedShares !== undefined
          ? remainingCollateral(m.hub.totalAdded, current.hubAddedShares, current.position.suppliedShares, amount)
          : 0n;
      break;
    }
    case 'borrow': {
      const shares = rayDivUp(amount, row.drawnIndex);
      row.drawnShares += shares;
      row.borrowing = true;
      break;
    }
    case 'repay': {
      const repaid = repayment(row.drawnShares, row.drawnIndex, row.premiumDebtRay, amount);
      row.drawnShares = repaid.drawnShares;
      row.premiumDebtRay = repaid.premiumDebtRay;
      row.borrowing = row.drawnShares > 0n || row.premiumDebtRay > 0n;
      break;
    }
    case 'collateral':
      if (action.enable) row.collateralFactor = m.dynamic.collateralFactor;
      row.usingAsCollateral = !!action.enable;
      break;
  }

  const after = computeAccount(inputs);
  return { before, after };
}

/** Asset amount a user can still borrow from a reserve keeping HF ≥ targetHf (WAD), bounded by liquidity/caps. */
export function maxBorrowable(market: SpokeMarket, account: AccountDerived, targetHfWad = 10n ** 18n + 10n ** 16n): bigint {
  // capacity: Σ cf×value / BPS must stay ≥ debt × targetHf → debt_max = capacity × WAD / targetHf
  const debtMax = (account.borrowCapacityValue * 10n ** 18n) / targetHfWad;
  const room = debtMax > account.totalDebtValue ? debtMax - account.totalDebtValue : 0n;
  const byHf = market.price === 0n ? 0n : room / (market.price * 10n ** BigInt(18 - market.reserve.decimals));
  const candidates = [byHf, market.availableLiquidity];
  if (market.borrowCapRemaining !== null) candidates.push(market.borrowCapRemaining);
  return candidates.reduce((a, b) => (a < b ? a : b));
}
