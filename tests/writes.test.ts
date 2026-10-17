import { describe, expect, it } from 'vitest';
import { decodeFunctionData, type Address } from 'viem';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spokeAbi, nativeTokenGatewayAbi, erc20Abi } from '../src/abi';
import { buildTxPlan, repayApprovalAmount } from '../src/protocol/writes';
import { MAX_UINT256 } from '../src/protocol/math/units';
import type { SpokeMarket, UserReserve } from '../src/protocol/types';

const fixtureFile = readdirSync(join(__dirname, 'fixtures')).find((f) => f.endsWith('.json'))!;
const fx = JSON.parse(readFileSync(join(__dirname, 'fixtures', fixtureFile), 'utf8'));
const revive = (m: Record<string, unknown>): SpokeMarket =>
  ({ ...m, reserve: { ...(m.reserve as object), reserveId: BigInt((m.reserve as { reserveId: string }).reserveId) }, dynamic: { collateralFactor: 8300n, maxLiquidationBonus: 10500n, liquidationFee: 1000n } }) as unknown as SpokeMarket;
const market = revive(fx.markets[0]);
const user = '0x1111111111111111111111111111111111111111' as Address;
const gateway = '0x2222222222222222222222222222222222222222' as Address;
const base = { market, user, nativeTokenGateway: gateway };
const ur = (allowance: bigint, supplied = 0n): UserReserve =>
  ({ reserveId: market.reserve.reserveId, allowance, walletBalance: 10n ** 20n, supplied, usingAsCollateral: supplied > 0n, borrowing: false, position: { drawnShares: 0n, premiumShares: 0n, premiumOffsetRay: 0n, suppliedShares: 0n, dynamicConfigKey: 0 }, collateralAssets: supplied, drawnDebt: 0n, premiumDebtRay: 0n, userDynamic: market.dynamic }) as UserReserve;

const decode = (abi: typeof spokeAbi | typeof nativeTokenGatewayAbi | typeof erc20Abi, data: `0x${string}`) => decodeFunctionData({ abi, data });

describe('buildTxPlan', () => {
  it('supply without allowance → approve(spoke) then supply', () => {
    const plan = buildTxPlan({ ...base, kind: 'supply', amount: 10n ** 18n, userReserve: ur(0n) });
    expect(plan.steps.map((s) => s.kind)).toEqual(['approve', 'action']);
    const approve = decode(erc20Abi, plan.steps[0].request.data);
    expect(plan.steps[0].request.to).toBe(market.reserve.underlying);
    expect(approve.args).toEqual([market.spoke, 10n ** 18n]); // spender is the Spoke, not the hub
    const supply = decode(spokeAbi, plan.steps[1].request.data);
    expect(supply.functionName).toBe('supply');
    expect(supply.args).toEqual([market.reserve.reserveId, 10n ** 18n, user]);
  });

  it('supply with enough allowance → single step; first collateral supply enables collateral', () => {
    const plan = buildTxPlan({ ...base, kind: 'supply', amount: 5n, userReserve: ur(10n), enableCollateralAfterSupply: true });
    expect(plan.steps.map((s) => s.kind)).toEqual(['action', 'collateral']);
    expect(decode(spokeAbi, plan.steps[1].request.data).functionName).toBe('setUsingAsCollateral');
  });

  it('withdraw max uses uint256.max', () => {
    const plan = buildTxPlan({ ...base, kind: 'withdraw', amount: 1n, max: true });
    expect(decode(spokeAbi, plan.steps[0].request.data).args).toEqual([market.reserve.reserveId, MAX_UINT256, user]);
  });

  it('repay max approves debt + buffer and repays uint256.max', () => {
    const debt = 1_000_000n;
    const plan = buildTxPlan({ ...base, kind: 'repay', amount: debt, max: true, userReserve: ur(0n) });
    expect(decode(erc20Abi, plan.steps[0].request.data).args).toEqual([market.spoke, repayApprovalAmount(debt)]);
    expect(decode(spokeAbi, plan.steps[1].request.data).args).toEqual([market.reserve.reserveId, MAX_UINT256, user]);
  });

  it('native supply without gateway approval → setUserPositionManager then supplyNative with value', () => {
    const plan = buildTxPlan({ ...base, kind: 'supply', amount: 7n, useNative: true, gatewayApproved: false });
    expect(plan.steps.map((s) => s.kind)).toEqual(['setPositionManager', 'action']);
    expect(decode(spokeAbi, plan.steps[0].request.data).args).toEqual([gateway, true]);
    const native = decode(nativeTokenGatewayAbi, plan.steps[1].request.data);
    expect(native.functionName).toBe('supplyNative');
    expect(native.args).toEqual([market.spoke, market.reserve.reserveId, 7n]);
    expect(plan.steps[1].request.value).toBe(7n);
    expect(plan.steps[1].request.to).toBe(gateway);
  });

  it('native withdraw with approved gateway → one step, no value', () => {
    const plan = buildTxPlan({ ...base, kind: 'withdraw', amount: 3n, useNative: true, gatewayApproved: true });
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0].request.value).toBeUndefined();
    expect(decode(nativeTokenGatewayAbi, plan.steps[0].request.data).functionName).toBe('withdrawNative');
  });

  it('collateral toggle', () => {
    const plan = buildTxPlan({ ...base, kind: 'collateral', amount: 0n, enable: false });
    expect(decode(spokeAbi, plan.steps[0].request.data).args).toEqual([market.reserve.reserveId, false, user]);
  });
});
