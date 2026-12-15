import type { SpokeMarket, UserReserve } from 'protocol/types';
import type { AccountDerived } from 'protocol/math/account';
import { reserveTotalDebt } from 'protocol/math/account';
import { maxBorrowable } from 'protocol/math/simulate';
import { BPS, WAD, fromValue, min, toValue } from 'protocol/math/units';
import type { ActionKind } from 'protocol/writes';
import { repayApprovalAmount } from 'protocol/writes';

export const HF_TARGET = WAD + WAD / 100n; // keep HF ≥ 1.01 for max actions
/** native coin kept aside for gas when supplying/repaying with the native token */
export const NATIVE_GAS_RESERVE = 5n * 10n ** 15n; // 0.005

export interface LimitInput {
  kind: ActionKind;
  market: SpokeMarket;
  userReserve?: UserReserve;
  account?: AccountDerived;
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
  /** a Max click may take the whole position (all of the supply, all of the debt) */
  wholeOnMax: boolean;
  /** repay only: the wallet holds the debt (not necessarily the buffer the whole-debt plan approves) */
  coversDebt?: boolean;
}

/** Maximum amount for an action, honouring wallet balance, position, caps, liquidity and HF ≥ 1.01. */
export function actionLimit({
  kind,
  market,
  userReserve,
  account,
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
      if (userReserve?.usingAsCollateral && account && account.totalDebtValueRay > 0n && userReserve.userDynamic.collateralFactor > 0n) {
        // keep Σ cf×value / BPS ≥ debt × HF_TARGET  →  withdrawable value ≤ (capacity − debt×target) / cf
        const requiredCapacity = (account.totalDebtValue * HF_TARGET) / WAD;
        const room = account.borrowCapacityValue > requiredCapacity ? account.borrowCapacityValue - requiredCapacity : 0n;
        const withdrawableValue = (room * BPS) / userReserve.userDynamic.collateralFactor;
        const byHf = fromValue(withdrawableValue, market.reserve.decimals, market.price);
        max = min(max, byHf);
      }
      return { max, label: 'Supplied', wholeOnMax: supplied > 0n && max === supplied };
    }
    case 'borrow': {
      if (market.config.paused) return { max: 0n, label: 'Available to borrow', blocked: 'Reserve is paused', wholeOnMax: false };
      if (market.config.frozen) return { max: 0n, label: 'Available to borrow', blocked: 'Reserve is frozen', wholeOnMax: false };
      if (!market.config.borrowable)
        return { max: 0n, label: 'Available to borrow', blocked: 'Asset is not borrowable on this spoke', wholeOnMax: false };
      if (!market.line.active || market.line.halted)
        return { max: 0n, label: 'Available to borrow', blocked: 'Market is not active on the hub', wholeOnMax: false };
      if (!account) return { max: 0n, label: 'Available to borrow', wholeOnMax: false };
      return { max: maxBorrowable(market, account, HF_TARGET), label: 'Available to borrow', wholeOnMax: false };
    }
    case 'repay': {
      if (market.config.paused) return { max: 0n, label: 'Debt', blocked: 'Reserve is paused', wholeOnMax: false };
      if (debt === 0n) return { max: 0n, label: 'Debt', blocked: 'No debt in this reserve', wholeOnMax: false };
      return {
        max: min(debt, wallet),
        label: wallet < debt ? 'Wallet balance' : 'Debt',
        wholeOnMax: wallet >= repayApprovalAmount(debt),
        coversDebt: wallet >= debt
      };
    }
    case 'collateral':
      return { max: 0n, label: '', wholeOnMax: false };
  }
}

export const valueOf = (amount: bigint, m: SpokeMarket) => toValue(amount, m.reserve.decimals, m.price);

/** Max may send the protocol's whole-position amount only while the field still covers the whole position within the
 * 0.1 % buffer the plan adds (interest accrued since the click); otherwise the plan sends exactly the field. */
export const sendsWholePosition = (kind: ActionKind, isMax: boolean, limit: Limit, amount: bigint | null | undefined): boolean =>
  (kind === 'withdraw' || kind === 'repay') &&
  isMax &&
  limit.wholeOnMax &&
  !!amount &&
  amount > 0n &&
  repayApprovalAmount(amount) >= limit.max &&
  repayApprovalAmount(limit.max) >= amount;

/** Max on the whole debt from a wallet without the buffer sends exactly the debt shown: interest accrued until the
 * block stays, and the form says so. */
export const maxLeavesInterest = (kind: ActionKind, isMax: boolean, limit: Limit, amount: bigint | null | undefined): boolean =>
  kind === 'repay' && isMax && limit.coversDebt === true && !limit.wholeOnMax && !!amount && amount >= limit.max;
