import type { SpokeMarket, UserReserve, UserSpokePositions, UserAccount } from 'protocol/types';
import { reserveTotalDebt } from 'protocol/math/account';
import { simulate } from 'protocol/math/simulate';
import { WAD, min, toValue } from 'protocol/math/units';
import type { ActionKind } from 'protocol/writes';
import { repayApprovalAmount } from 'protocol/writes';

export const HF_TARGET = WAD + WAD / 100n; // keep HF ≥ 1.01 for max actions
/** native coin kept aside for gas when supplying/repaying with the native token */
export const NATIVE_GAS_RESERVE = 5n * 10n ** 15n; // 0.005

export const requiredHealthFactor = (kind: ActionKind, collateral = false) =>
  kind === 'borrow' || (kind === 'withdraw' && collateral) ? HF_TARGET : undefined;

export const firstCollateralSupply = (market: SpokeMarket, position: UserReserve) =>
  market.dynamic.collateralFactor > 0n &&
  position.supplied === 0n &&
  position.position.suppliedShares === 0n &&
  !position.usingAsCollateral;

export interface LimitInput {
  kind: ActionKind;
  market: SpokeMarket;
  userReserve?: UserReserve;
  account?: UserAccount;
  context?: { markets: SpokeMarket[]; positions: UserSpokePositions };
  useNative: boolean;
  isWrappedNative: boolean;
  gasTokenReserve: bigint;
  nativeBalance: bigint;
}

export interface Limit {
  /** maximum amount the form allows (asset units) */
  max: bigint;
  /** label for the balance line */
  label: string;
  /** reason the action is unavailable, if any */
  blocked?: string;
  /** A Max click may cover the debt and a bounded interest allowance */
  wholeOnMax: boolean;
  /** repay only: the wallet holds the debt (not necessarily the buffer the whole-debt plan approves) */
  coversDebt?: boolean;
  spendable?: bigint;
}

/** Maximum amount for an action, honouring wallet balance, position, caps, liquidity and HF ≥ 1.01. */
export function actionLimit({
  kind,
  market,
  userReserve,
  account,
  context,
  useNative,
  isWrappedNative,
  gasTokenReserve,
  nativeBalance
}: LimitInput): Limit {
  const tokenBalance = userReserve?.walletBalance ?? 0n;
  const wallet =
    useNative && isWrappedNative
      ? nativeBalance > NATIVE_GAS_RESERVE
        ? nativeBalance - NATIVE_GAS_RESERVE
        : 0n
      : tokenBalance > gasTokenReserve
        ? tokenBalance - gasTokenReserve
        : 0n;
  const supplied = userReserve?.supplied ?? 0n;
  const debt = userReserve ? reserveTotalDebt(userReserve.position.drawnShares, market.hub.drawnIndex, userReserve.premiumDebtRay) : 0n;

  const safeMaximum = (type: 'borrow' | 'withdraw', ceiling: bigint) => {
    if (!context || market.price <= 0n) return 0n;
    const { markets, positions } = context;
    if (type === 'withdraw' && userReserve?.hubAddedShares === undefined) return 0n;
    const safe = (amount: bigint) =>
      simulate(markets, positions, { type, reserveId: market.reserve.reserveId, amount }).after.healthFactor >= HF_TARGET;
    if (safe(ceiling)) return ceiling;
    let low = 0n,
      high = ceiling;
    while (high - low > 1n) {
      const mid = (high + low) / 2n;
      if (safe(mid)) low = mid;
      else high = mid;
    }
    return low;
  };

  switch (kind) {
    case 'supply': {
      if (market.config.paused) return { max: 0n, label: 'Wallet balance', blocked: 'Reserve is paused', wholeOnMax: false };
      if (market.config.frozen) return { max: 0n, label: 'Wallet balance', blocked: 'Reserve is frozen', wholeOnMax: false };
      if (!market.line.active || market.line.halted)
        return { max: 0n, label: 'Wallet balance', blocked: 'Market is not active on the hub', wholeOnMax: false };
      const capped = market.supplyCapRemaining === null ? wallet : min(wallet, market.supplyCapRemaining);
      if (market.supplyCapRemaining === 0n) return { max: 0n, label: 'Wallet balance', blocked: 'Supply cap reached', wholeOnMax: false };
      return { max: capped, label: 'Wallet balance', wholeOnMax: false };
    }
    case 'withdraw': {
      if (market.config.paused) return { max: 0n, label: 'Supplied', blocked: 'Reserve is paused', wholeOnMax: false };
      let max = min(supplied, market.hub.liquidity);
      if (userReserve?.usingAsCollateral && (!account || account.totalDebtValueRay > 0n)) max = safeMaximum('withdraw', max);
      return { max, label: 'Supplied', wholeOnMax: false };
    }
    case 'borrow': {
      if (market.config.paused) return { max: 0n, label: 'Available to borrow', blocked: 'Reserve is paused', wholeOnMax: false };
      if (market.config.frozen) return { max: 0n, label: 'Available to borrow', blocked: 'Reserve is frozen', wholeOnMax: false };
      if (!market.config.borrowable)
        return { max: 0n, label: 'Available to borrow', blocked: 'Asset is not borrowable on this spoke', wholeOnMax: false };
      if (!market.line.active || market.line.halted)
        return { max: 0n, label: 'Available to borrow', blocked: 'Market is not active on the hub', wholeOnMax: false };
      if (!account) return { max: 0n, label: 'Available to borrow', wholeOnMax: false };
      return { max: safeMaximum('borrow', market.availableLiquidity), label: 'Available to borrow', wholeOnMax: false };
    }
    case 'repay': {
      if (market.config.paused) return { max: 0n, label: 'Debt', blocked: 'Reserve is paused', wholeOnMax: false };
      if (debt === 0n) return { max: 0n, label: 'Debt', blocked: 'No debt in this reserve', wholeOnMax: false };
      return {
        max: min(debt, wallet),
        label: wallet < debt ? 'Wallet balance' : 'Debt',
        wholeOnMax: wallet >= repayApprovalAmount(debt),
        coversDebt: wallet >= debt,
        spendable: wallet
      };
    }
    case 'collateral':
      return { max: 0n, label: '', wholeOnMax: false };
  }
}

export const valueOf = (amount: bigint, m: SpokeMarket) => toValue(amount, m.reserve.decimals, m.price);

// The field remembers the debt at the click. Refreshes may invalidate that choice, never widen it.
export const sendsWholePosition = (kind: ActionKind, buffered: boolean, limit: Limit, amount: bigint | null | undefined): boolean =>
  kind === 'repay' &&
  buffered &&
  !!amount &&
  amount > 0n &&
  limit.coversDebt === true &&
  (limit.spendable ?? 0n) >= repayApprovalAmount(amount) &&
  repayApprovalAmount(amount) >= limit.max &&
  repayApprovalAmount(limit.max) >= amount;

export function repaymentQuote(limit: Limit, amount: bigint, buffered: boolean) {
  const cap = buffered ? repayApprovalAmount(amount) : amount;
  const blocked = buffered && !sendsWholePosition('repay', true, limit, amount) ? 'Debt or balance changed. Choose Max again.' : undefined;
  return { cap, blocked };
}

export const maxLeavesInterest = (kind: ActionKind, isMax: boolean, limit: Limit, amount: bigint | null | undefined) =>
  kind === 'repay' && isMax && limit.coversDebt === true && !limit.wholeOnMax && !!amount && repayApprovalAmount(amount) >= limit.max;
