import type { SpokeMarket, UserReserve } from 'protocol/types';
import type { AccountDerived } from 'protocol/math/account';
import { reserveTotalDebt } from 'protocol/math/account';
import { maxBorrowable } from 'protocol/math/simulate';
import { BPS, WAD, fromValue, min, toValue } from 'protocol/math/units';
import type { ActionKind } from 'protocol/writes';

export const HF_TARGET = WAD + WAD / 100n; // keep HF ≥ 1.01 for max actions
/** native coin kept aside for gas when supplying/repaying with the native token */
export const NATIVE_GAS_RESERVE = 5n * 10n ** 15n; // 0.005

export interface LimitInput {
  kind: ActionKind;
  market: SpokeMarket;
  userReserve?: UserReserve;
  account?: AccountDerived;
  useNative: boolean;
  nativeBalance: bigint;
}

export interface Limit {
  /** maximum amount the form allows (asset units) */
  max: bigint;
  /** label for the balance line */
  label: string;
  /** reason the action is unavailable, if any */
  blocked?: string;
}

/** Maximum amount for an action, honouring wallet balance, position, caps, liquidity and HF ≥ 1.01. */
export function actionLimit({ kind, market, userReserve, account, useNative, nativeBalance }: LimitInput): Limit {
  const wallet = useNative
    ? nativeBalance > NATIVE_GAS_RESERVE
      ? nativeBalance - NATIVE_GAS_RESERVE
      : 0n
    : (userReserve?.walletBalance ?? 0n);
  const supplied = userReserve?.supplied ?? 0n;
  const debt = userReserve ? reserveTotalDebt(userReserve.position.drawnShares, market.hub.drawnIndex, userReserve.premiumDebtRay) : 0n;

  switch (kind) {
    case 'supply': {
      if (market.config.paused) return { max: 0n, label: 'Wallet balance', blocked: 'Reserve is paused' };
      if (market.config.frozen) return { max: 0n, label: 'Wallet balance', blocked: 'Reserve is frozen' };
      if (!market.line.active || market.line.halted)
        return { max: 0n, label: 'Wallet balance', blocked: 'Market is not active on the hub' };
      const capped = market.supplyCapRemaining === null ? wallet : min(wallet, market.supplyCapRemaining);
      if (market.supplyCapRemaining === 0n) return { max: 0n, label: 'Wallet balance', blocked: 'Supply cap reached' };
      return { max: capped, label: 'Wallet balance' };
    }
    case 'withdraw': {
      if (market.config.paused) return { max: 0n, label: 'Supplied', blocked: 'Reserve is paused' };
      let max = min(supplied, market.hub.liquidity);
      if (userReserve?.usingAsCollateral && account && account.totalDebtValueRay > 0n && userReserve.userDynamic.collateralFactor > 0n) {
        // keep Σ cf×value / BPS ≥ debt × HF_TARGET  →  withdrawable value ≤ (capacity − debt×target) / cf
        const requiredCapacity = (account.totalDebtValue * HF_TARGET) / WAD;
        const room = account.borrowCapacityValue > requiredCapacity ? account.borrowCapacityValue - requiredCapacity : 0n;
        const withdrawableValue = (room * BPS) / userReserve.userDynamic.collateralFactor;
        const byHf = fromValue(withdrawableValue, market.reserve.decimals, market.price);
        max = min(max, byHf);
      }
      return { max, label: 'Supplied' };
    }
    case 'borrow': {
      if (market.config.paused) return { max: 0n, label: 'Available to borrow', blocked: 'Reserve is paused' };
      if (market.config.frozen) return { max: 0n, label: 'Available to borrow', blocked: 'Reserve is frozen' };
      if (!market.config.borrowable) return { max: 0n, label: 'Available to borrow', blocked: 'Asset is not borrowable on this spoke' };
      if (!market.line.active || market.line.halted)
        return { max: 0n, label: 'Available to borrow', blocked: 'Market is not active on the hub' };
      if (!account) return { max: 0n, label: 'Available to borrow' };
      return { max: maxBorrowable(market, account, HF_TARGET), label: 'Available to borrow' };
    }
    case 'repay': {
      if (market.config.paused) return { max: 0n, label: 'Debt', blocked: 'Reserve is paused' };
      if (debt === 0n) return { max: 0n, label: 'Debt', blocked: 'No debt in this reserve' };
      return { max: min(debt, wallet), label: wallet < debt ? 'Wallet balance' : 'Debt' };
    }
    case 'collateral':
      return { max: 0n, label: '' };
  }
}

export const valueOf = (amount: bigint, m: SpokeMarket) => toValue(amount, m.reserve.decimals, m.price);
