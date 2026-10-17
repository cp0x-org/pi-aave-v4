import type { SpokeMarket, UserSpokePositions } from '../types';
import { computeAccount, type AccountDerived, type AccountReserveInput } from './account';
import { rayDivUp } from './units';

export type ActionType = 'supply' | 'withdraw' | 'borrow' | 'repay' | 'collateral';

export interface SimAction {
  type: ActionType;
  reserveId: bigint;
  /** asset units; ignored for 'collateral' */
  amount?: bigint;
  /** for 'collateral' */
  enable?: boolean;
}

/** Actions after which the Spoke refreshes the user's dynamic config to the reserve's current key. */
const RISK_INCREASING: ActionType[] = ['borrow', 'withdraw', 'collateral'];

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
 * Simulates the account state after an action. Debt is tracked in drawn shares (premium shares are
 * re-derived by the Spoke on every action; we approximate by scaling premium debt with drawn debt).
 */
export function simulate(markets: SpokeMarket[], positions: UserSpokePositions, action: SimAction): Simulation {
  const before = computeAccount(accountInputs(markets, positions));
  const riskIncreasing = RISK_INCREASING.includes(action.type);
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
      row.collateralAssets += amount;
      // new supplies are enabled as collateral by default only if CF > 0 and the user already uses it; keep as-is
      break;
    case 'withdraw': {
      row.collateralAssets = amount >= row.collateralAssets ? 0n : row.collateralAssets - amount;
      break;
    }
    case 'borrow': {
      const shares = rayDivUp(amount, row.drawnIndex);
      row.drawnShares += shares;
      row.borrowing = true;
      break;
    }
    case 'repay': {
      const debtRay = row.drawnShares * row.drawnIndex + row.premiumDebtRay;
      const amountRay = amount * 10n ** 27n;
      if (amountRay >= debtRay) {
        row.drawnShares = 0n;
        row.premiumDebtRay = 0n;
        row.borrowing = false;
      } else {
        // premium is repaid first (UserPositionUtils.calculateRestoreAmount), then drawn
        if (amountRay <= row.premiumDebtRay) {
          row.premiumDebtRay -= amountRay;
        } else {
          const drawnPart = amount - (row.premiumDebtRay + 10n ** 27n - 1n) / 10n ** 27n;
          row.premiumDebtRay = 0n;
          row.drawnShares -= (drawnPart * 10n ** 27n) / row.drawnIndex;
          if (row.drawnShares < 0n) row.drawnShares = 0n;
        }
      }
      break;
    }
    case 'collateral':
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
