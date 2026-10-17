import type { Address, ContractFunctionParameters } from 'viem';
import { erc20Abi, hubAbi, irStrategyAbi, oracleAbi, spokeAbi } from 'abi';
import type { CallResult } from '../types';

/** A single multicall item compatible with viem `multicall` and wagmi `useReadContracts`. */
export type Call = ContractFunctionParameters;

export const spokeCall = <F extends string>(address: Address, functionName: F, args?: readonly unknown[]) =>
  ({ address, abi: spokeAbi, functionName, args }) as unknown as Call;
export const hubCall = <F extends string>(address: Address, functionName: F, args?: readonly unknown[]) =>
  ({ address, abi: hubAbi, functionName, args }) as unknown as Call;
export const oracleCall = <F extends string>(address: Address, functionName: F, args?: readonly unknown[]) =>
  ({ address, abi: oracleAbi, functionName, args }) as unknown as Call;
export const irCall = <F extends string>(address: Address, functionName: F, args?: readonly unknown[]) =>
  ({ address, abi: irStrategyAbi, functionName, args }) as unknown as Call;
export const erc20Call = <F extends string>(address: Address, functionName: F, args?: readonly unknown[]) =>
  ({ address, abi: erc20Abi, functionName, args }) as unknown as Call;

/** Unwrap a multicall result or throw (used by parsers; callers decide how to surface failures). */
export function unwrap<T>(r: CallResult<T> | undefined, label: string): T {
  if (!r) throw new Error(`missing result for ${label}`);
  if (r.status === 'failure') throw new Error(`${label}: ${r.error?.message ?? 'call failed'}`);
  return r.result;
}

/** Like unwrap but returns `fallback` on failure (optional calls such as IR data). */
export function unwrapOr<T>(r: CallResult<T> | undefined, fallback: T): T {
  return r && r.status === 'success' ? r.result : fallback;
}

/** Sequential cursor over a flat result array, matching the order calls were planned. */
export class ResultCursor {
  private i = 0;
  constructor(private readonly results: readonly CallResult[]) {}
  next<T>(label: string): T {
    return unwrap(this.results[this.i++] as CallResult<T>, label);
  }
  nextOr<T>(fallback: T): T {
    return unwrapOr(this.results[this.i++] as CallResult<T>, fallback);
  }
  get remaining() {
    return this.results.length - this.i;
  }
}
