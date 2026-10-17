import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError, decodeErrorResult, type Hex } from 'viem';
import { hubAbi, nativeTokenGatewayAbi, spokeAbi } from 'abi';

const MESSAGES: Record<string, string> = {
  HealthFactorBelowThreshold: 'This would leave the position undercollateralized (health factor below 1).',
  HealthFactorNotBelowThreshold: 'The position is healthy and cannot be liquidated.',
  ReserveFrozen: 'The reserve is frozen: no new supplies or borrows.',
  ReservePaused: 'The reserve is paused.',
  ReserveNotBorrowable: 'This asset cannot be borrowed on this market.',
  ReserveNotBorrowed: 'You have no debt in this reserve.',
  ReserveNotSupplied: 'You have no supply in this reserve.',
  ReserveNotEnabledAsCollateral: 'The asset is not enabled as collateral.',
  ReserveNotListed: 'Unknown reserve.',
  MaximumUserReservesExceeded: 'You reached the maximum number of reserves per position on this market.',
  MustNotLeaveDust: 'The remaining amount would be too small (dust). Use Max instead.',
  InvalidAmount: 'Invalid amount.',
  Unauthorized: 'Not authorized (position manager not approved?).',
  SpokeCapExceeded: 'The market cap for this asset would be exceeded.',
  AddCapExceeded: 'Deposit cap reached for this market.',
  DrawCapExceeded: 'Borrow cap reached for this market.',
  InsufficientLiquidity: 'Not enough liquidity in the hub right now.',
  SpokeNotActive: 'This market is not active on the hub.',
  SpokeHalted: 'This market is halted on the hub.',
  NativeAmountMismatch: 'Sent value does not match the amount.',
  NotNativeWrappedAsset: 'This reserve is not the wrapped native token.'
};

const ABIS = [spokeAbi, hubAbi, nativeTokenGatewayAbi];

export interface FriendlyError {
  title: string;
  detail?: string;
  /** user cancelled in the wallet — informational, not an error */
  rejected: boolean;
}

/** Turns a viem/wallet error into a short message; decodes custom errors of the Spoke/Hub/Gateway. */
export function describeError(err: unknown): FriendlyError {
  if (err instanceof BaseError) {
    if (err.walk((e) => e instanceof UserRejectedRequestError)) return { title: 'Transaction rejected in wallet', rejected: true };
    const reverted = err.walk((e) => e instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    const name = reverted?.data?.errorName ?? decodeFromRaw(err);
    if (name) return { title: MESSAGES[name] ?? `Contract error: ${name}`, detail: name, rejected: false };
    return { title: err.shortMessage || err.message, detail: err.details, rejected: false };
  }
  if (err instanceof Error) return { title: err.message.slice(0, 200), rejected: false };
  return { title: 'Unknown error', rejected: false };
}

function decodeFromRaw(err: BaseError): string | undefined {
  const m = /(0x[0-9a-fA-F]{8,})/.exec(err.details ?? err.message);
  if (!m) return undefined;
  for (const abi of ABIS) {
    try {
      return decodeErrorResult({ abi, data: m[1] as Hex }).errorName;
    } catch {
      /* try next abi */
    }
  }
  return undefined;
}
