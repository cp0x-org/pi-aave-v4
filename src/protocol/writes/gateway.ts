import { encodeFunctionData, type Address } from 'viem';
import { nativeTokenGatewayAbi } from 'abi';
import type { TxRequest } from './spoke';

/** NativeTokenGateway: wraps/unwraps the chain's native coin. Requires the gateway to be an approved position manager of the user. */
export const supplyNativeTx = (gateway: Address, spoke: Address, reserveId: bigint, amount: bigint, asCollateral: boolean): TxRequest => ({
  to: gateway,
  value: amount,
  data: encodeFunctionData({
    abi: nativeTokenGatewayAbi,
    functionName: asCollateral ? 'supplyAsCollateralNative' : 'supplyNative',
    args: [spoke, reserveId, amount]
  })
});

export const withdrawNativeTx = (gateway: Address, spoke: Address, reserveId: bigint, amount: bigint): TxRequest => ({
  to: gateway,
  data: encodeFunctionData({ abi: nativeTokenGatewayAbi, functionName: 'withdrawNative', args: [spoke, reserveId, amount] })
});

export const borrowNativeTx = (gateway: Address, spoke: Address, reserveId: bigint, amount: bigint): TxRequest => ({
  to: gateway,
  data: encodeFunctionData({ abi: nativeTokenGatewayAbi, functionName: 'borrowNative', args: [spoke, reserveId, amount] })
});

/** Sends `amount` of native coin; the gateway refunds anything above the outstanding debt. */
export const repayNativeTx = (gateway: Address, spoke: Address, reserveId: bigint, amount: bigint): TxRequest => ({
  to: gateway,
  value: amount,
  data: encodeFunctionData({ abi: nativeTokenGatewayAbi, functionName: 'repayNative', args: [spoke, reserveId, amount] })
});
