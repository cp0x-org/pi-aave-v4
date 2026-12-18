import type { Address } from 'viem';
import type { SpokeMarket, UserReserve } from '../types';
import { borrowNativeTx, repayNativeTx, supplyNativeTx, withdrawNativeTx } from './gateway';
import {
  approveTx,
  borrowTx,
  repayTx,
  setUserPositionManagerTx,
  setUsingAsCollateralTx,
  supplyTx,
  withdrawTx,
  type TxRequest
} from './spoke';

export type ActionKind = 'supply' | 'withdraw' | 'borrow' | 'repay' | 'collateral';

export interface ActionInput {
  kind: ActionKind;
  market: SpokeMarket;
  user: Address;
  /** Original field amount. Only a funded full repayment may use a bounded interest allowance. */
  amount: bigint;
  max?: boolean;
  /** collateral toggle target */
  enable?: boolean;
  /** route through NativeTokenGateway (only valid when the underlying is the wrapped native token) */
  useNative?: boolean;
  nativeTokenGateway: Address;
  /** current user state (allowance, gateway approval); undefined when unknown → assume approvals needed */
  userReserve?: UserReserve;
  gatewayApproved?: boolean;
  /** when supplying ERC20 as the first supply of a collateral-able reserve, also enable collateral */
  enableCollateralAfterSupply?: boolean;
}

export type TxStepKind = 'approve' | 'setPositionManager' | 'action' | 'collateral';

export interface TxStep {
  kind: TxStepKind;
  label: string;
  description?: string;
  request: TxRequest;
}

export interface TxPlan {
  input: ActionInput;
  steps: TxStep[];
  /** human-readable summary, e.g. "Supply 1.5 WETH" */
  summary: string;
}

/** Tokens that refuse to change a non-zero allowance to another non-zero value (Ethereum USDT). */
const RESET_ALLOWANCE_FIRST: Record<number, readonly string[]> = { 1: ['0xdac17f958d2ee523a2206206994597c13d831ec7'] };

/** Repay-max approval buffer: debt keeps accruing between approve and repay (+0.1%, min 1 unit). */
export const repayApprovalAmount = (debt: bigint) => debt + debt / 1000n + 1n;

export function buildTxPlan(input: ActionInput): TxPlan {
  return { input, ...buildSteps(input) };
}

function buildSteps(input: ActionInput): Omit<TxPlan, 'input'> {
  const { kind, market, user, amount, max, useNative, nativeTokenGateway } = input;
  const spoke = market.spoke;
  const id = market.reserve.reserveId;
  const symbol = useNative ? 'native' : market.symbol;
  const steps: TxStep[] = [];
  const allowance = input.userReserve?.allowance ?? 0n;

  const ensureGateway = () => {
    if (!input.gatewayApproved) {
      steps.push({
        kind: 'setPositionManager',
        label: 'Enable native gateway',
        description: 'One-time approval that lets the NativeTokenGateway act on your position for ETH/AVAX operations.',
        request: setUserPositionManagerTx(spoke, nativeTokenGateway, true)
      });
    }
  };
  const ensureAllowance = (needed: bigint) => {
    if (allowance < needed) {
      if (allowance > 0n && RESET_ALLOWANCE_FIRST[market.chainId]?.includes(market.reserve.underlying.toLowerCase())) {
        steps.push({
          kind: 'approve',
          label: `Reset ${market.symbol} approval`,
          description: 'This token refuses to change a non-zero allowance; it is set to zero first.',
          request: approveTx(market.reserve.underlying, spoke, 0n)
        });
      }
      steps.push({
        kind: 'approve',
        label: `Approve ${market.symbol}`,
        description: 'Allows the Spoke to pull the tokens from your wallet.',
        request: approveTx(market.reserve.underlying, spoke, needed)
      });
    }
  };

  switch (kind) {
    case 'supply': {
      if (useNative) {
        ensureGateway();
        steps.push({
          kind: 'action',
          label: 'Supply',
          request: supplyNativeTx(nativeTokenGateway, spoke, id, amount, !!input.enableCollateralAfterSupply)
        });
      } else {
        ensureAllowance(amount);
        steps.push({ kind: 'action', label: 'Supply', request: supplyTx(spoke, id, amount, user) });
        if (input.enableCollateralAfterSupply) {
          steps.push({ kind: 'collateral', label: 'Enable as collateral', request: setUsingAsCollateralTx(spoke, id, true, user) });
        }
      }
      return { steps, summary: `Supply ${symbol}` };
    }
    case 'withdraw': {
      const amt = amount;
      if (useNative) {
        ensureGateway();
        steps.push({ kind: 'action', label: 'Withdraw', request: withdrawNativeTx(nativeTokenGateway, spoke, id, amt) });
      } else {
        steps.push({ kind: 'action', label: 'Withdraw', request: withdrawTx(spoke, id, amt, user) });
      }
      return { steps, summary: `Withdraw ${symbol}` };
    }
    case 'borrow': {
      if (useNative) {
        ensureGateway();
        steps.push({ kind: 'action', label: 'Borrow', request: borrowNativeTx(nativeTokenGateway, spoke, id, amount) });
      } else {
        steps.push({ kind: 'action', label: 'Borrow', request: borrowTx(spoke, id, amount, user) });
      }
      return { steps, summary: `Borrow ${symbol}` };
    }
    case 'repay': {
      if (useNative) {
        ensureGateway();
        // native repay must send the exact value; for "max" send debt + buffer, the gateway refunds the surplus
        steps.push({
          kind: 'action',
          label: 'Repay',
          request: repayNativeTx(nativeTokenGateway, spoke, id, max ? repayApprovalAmount(amount) : amount)
        });
      } else {
        ensureAllowance(max ? repayApprovalAmount(amount) : amount);
        steps.push({ kind: 'action', label: 'Repay', request: repayTx(spoke, id, max ? repayApprovalAmount(amount) : amount, user) });
      }
      return { steps, summary: `Repay ${symbol}` };
    }
    case 'collateral': {
      steps.push({
        kind: 'action',
        label: input.enable ? 'Enable as collateral' : 'Disable as collateral',
        request: setUsingAsCollateralTx(spoke, id, !!input.enable, user)
      });
      return { steps, summary: `${input.enable ? 'Enable' : 'Disable'} ${market.symbol} as collateral` };
    }
  }
}
