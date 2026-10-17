import { encodeFunctionData, type Address, type Hex } from 'viem';
import { erc20Abi, spokeAbi } from 'abi';
import { MAX_UINT256 } from '../math/units';

export interface TxRequest {
  to: Address;
  data: Hex;
  value?: bigint;
}

export const approveTx = (token: Address, spender: Address, amount: bigint): TxRequest => ({
  to: token,
  data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amount] })
});

export const supplyTx = (spoke: Address, reserveId: bigint, amount: bigint, onBehalfOf: Address): TxRequest => ({
  to: spoke,
  data: encodeFunctionData({ abi: spokeAbi, functionName: 'supply', args: [reserveId, amount, onBehalfOf] })
});

/** amount = MAX_UINT256 withdraws everything (the Spoke caps it to the withdrawable balance). */
export const withdrawTx = (spoke: Address, reserveId: bigint, amount: bigint, onBehalfOf: Address): TxRequest => ({
  to: spoke,
  data: encodeFunctionData({ abi: spokeAbi, functionName: 'withdraw', args: [reserveId, amount, onBehalfOf] })
});

export const borrowTx = (spoke: Address, reserveId: bigint, amount: bigint, onBehalfOf: Address): TxRequest => ({
  to: spoke,
  data: encodeFunctionData({ abi: spokeAbi, functionName: 'borrow', args: [reserveId, amount, onBehalfOf] })
});

/** amount = MAX_UINT256 repays the full debt (drawn + premium). */
export const repayTx = (spoke: Address, reserveId: bigint, amount: bigint, onBehalfOf: Address): TxRequest => ({
  to: spoke,
  data: encodeFunctionData({ abi: spokeAbi, functionName: 'repay', args: [reserveId, amount, onBehalfOf] })
});

export const setUsingAsCollateralTx = (spoke: Address, reserveId: bigint, enable: boolean, onBehalfOf: Address): TxRequest => ({
  to: spoke,
  data: encodeFunctionData({ abi: spokeAbi, functionName: 'setUsingAsCollateral', args: [reserveId, enable, onBehalfOf] })
});

export const setUserPositionManagerTx = (spoke: Address, manager: Address, approve: boolean): TxRequest => ({
  to: spoke,
  data: encodeFunctionData({ abi: spokeAbi, functionName: 'setUserPositionManager', args: [manager, approve] })
});

export { MAX_UINT256 };
