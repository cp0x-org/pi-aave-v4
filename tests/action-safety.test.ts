import { expect, it } from 'vitest';
import { decodeFunctionData, maxUint256, zeroAddress } from 'viem';
import { spokeAbi, nativeTokenGatewayAbi } from 'abi';
import { reserveTotalDebt, computeAccount } from 'protocol/math/account';
import { accountInputs, simulate } from 'protocol/math/simulate';
import { WAD, RAY } from 'protocol/math/units';
import { buildTxPlan } from 'protocol/writes';
import { actionLimit, maxLeavesInterest } from 'features/actions/limits';
import type { SpokeMarket, UserReserve, UserSpokePositions } from 'protocol/types';

const market = (id: bigint, cf = 10000n) =>
  ({
    chainId: 1,
    spoke: zeroAddress,
    reserve: { reserveId: id, decimals: 18, collateralRisk: 0n },
    price: 1n,
    dynamic: { collateralFactor: cf },
    config: { borrowable: true },
    hub: { drawnIndex: RAY, liquidity: 2000n, totalAdded: 2000n },
    line: { active: true },
    availableLiquidity: 2000n,
    borrowCapRemaining: null
  }) as unknown as SpokeMarket;
const position = (id: bigint, supply: bigint, debt: bigint) =>
  ({
    reserveId: id,
    supplied: supply,
    collateralAssets: supply,
    usingAsCollateral: supply > 0n,
    borrowing: debt > 0n,
    userDynamic: { collateralFactor: 10000n },
    position: { drawnShares: debt, suppliedShares: supply },
    hubAddedShares: 2000n,
    premiumDebtRay: 0n,
    allowance: maxUint256,
    walletBalance: 20000000n
  }) as UserReserve;
const m = market(0n);
const base = { user: zeroAddress, nativeTokenGateway: zeroAddress, market: m, userReserve: position(0n, 0n, 1n), gatewayApproved: true };
it('never asks for an unbounded amount even with a pre-existing unlimited approval', () => {
  const { request } = buildTxPlan({ ...base, kind: 'repay', amount: 1_000_000n, max: true }).steps[0];
  expect(decodeFunctionData({ abi: spokeAbi, data: request.data }).args?.[1]).toBe(1_001_001n);
});
it('binds both arguments and native value to the spend limit', () => {
  for (const [kind, want] of [
    ['withdraw', 1000000n],
    ['repay', 1001001n]
  ] as const) {
    const { request } = buildTxPlan({ ...base, kind, amount: 1000000n, max: true, useNative: true }).steps[0];
    expect(decodeFunctionData({ abi: nativeTokenGatewayAbi, data: request.data }).args?.[2]).toBe(want);
    expect(request.value ?? 0n).toBe(kind === 'repay' ? want : 0n);
  }
});
it('rounds each debt component before adding', () => {
  expect(reserveTotalDebt(1n, (RAY * 12n) / 10n, (RAY * 3n) / 10n)).toBe(3n);
});
it('two units do not clear a 1.2 + 0.3 unit liability', () => {
  const r = position(0n, 0n, 1n);
  r.premiumDebtRay = (RAY * 3n) / 10n;
  const a = market(0n);
  a.hub.drawnIndex = (RAY * 12n) / 10n;
  const after = simulate([a], { reserves: [r] } as UserSpokePositions, { type: 'repay', reserveId: 0n, amount: 2n }).after;
  expect(after.totalDebtValueRay).toBe((RAY * 12n) / 10n);
});
it('discloses a possible remainder when interest overtakes an exact Max click', () => {
  expect(maxLeavesInterest('repay', true, { max: 1_000_001n, coversDebt: true, wholeOnMax: false, label: '' }, 1_000_000n)).toBe(true);
});
const markets = [m, market(1n, 8000n), market(2n)];
const positions = { reserves: [position(0n, 600n, 0n), position(1n, 600n, 0n), position(2n, 0n, 1000n)] } as UserSpokePositions;
const limits = {
  userReserve: positions.reserves[0],
  market: m,
  account: computeAccount(accountInputs(markets, positions)),
  useNative: false,
  isWrappedNative: false,
  gasTokenReserve: 0n,
  nativeBalance: 0n,
  context: { markets, positions }
};
it('sizes against refreshed factors of every collateral and includes exactly 1.01', () => {
  const limit = actionLimit({ ...limits, kind: 'withdraw' });
  expect(limit.max).toBe(70n);
  expect(simulate(markets, positions, { type: 'withdraw', reserveId: 0n, amount: 70n }).after.healthFactor).toBe((101n * WAD) / 100n);
});
it('limits a new loan by updated collateral factors and rounded-up drawn shares', () => {
  const debtMarket = { ...markets[2], hub: { ...markets[2].hub, drawnIndex: (RAY * 12n) / 10n } };
  const p = { ...positions, reserves: [...positions.reserves.slice(0, 2), position(2n, 0n, 0n)] };
  const max = actionLimit({
    ...limits,
    kind: 'borrow',
    market: debtMarket,
    userReserve: p.reserves[2],
    context: { markets: [m, markets[1], debtMarket], positions: p }
  }).max;
  expect(max).toBe(1069n);
});
it('uses the rounded-up shares burned instead of subtracting raw assets', () => {
  const c = market(0n);
  c.hub.totalAdded = 5_000_000n;
  const r = position(0n, 30n, 0n);
  r.hubAddedShares = 1_000_000n;
  r.position.suppliedShares = 10n;
  const a = simulate([c], { reserves: [r] } as UserSpokePositions, { type: 'withdraw', amount: 1n, reserveId: 0n }).after;
  expect(a.totalCollateralValue).toBe(27n);
});

it('blocks principal too small to burn a share while allowing premium-only repayment', async () => {
  const { repayment } = await import('protocol/math/simulate');
  expect(repayment(10n, (12n * RAY) / 10n, 0n, 1n).ineffective).toBe(true);
  expect(repayment(10n, (12n * RAY) / 10n, RAY, 1n).ineffective).toBe(false);
  expect(repayment(10n, (12n * RAY) / 10n, RAY, 2n).ineffective).toBe(true);
});
it('never silently replaces a buffered click with an exact payment or a bigger approval', async () => {
  const { repaymentQuote } = await import('features/actions/limits');
  const quote = (max: bigint, spendable: bigint, full = true) =>
    repaymentQuote({ max, spendable, wholeOnMax: false, coversDebt: true, label: '' }, 1000000n, full);
  expect(quote(1000500n, 1001001n).cap).toBe(1001001n);
  expect(quote(1000500n, 1001001n).blocked).toBeFalsy();
  expect(quote(1001002n, 2000000n).blocked).toBeTruthy();
  expect(quote(1000500n, 1000600n).blocked).toBeTruthy();
  expect(quote(1000500n, 2000000n, false).cap).toBe(1000000n);
});
it('requires fresh share data for withdrawal against a debt', () => {
  const p = { ...positions, reserves: positions.reserves.map((r) => ({ ...r, hubAddedShares: undefined })) };
  expect(actionLimit({ ...limits, kind: 'withdraw', userReserve: p.reserves[0], context: { markets, positions: p } }).max).toBe(0n);
});

it('only credits an atomic first deposit as collateral using its current factor', () => {
  const rows = [market(0n), market(1n, 7500n), market(2n)];
  const p = { reserves: [position(0n, 900n, 0n), position(1n, 0n, 0n), position(2n, 0n, 1000n)] } as UserSpokePositions;
  const action = { type: 'supply' as const, amount: 400n, reserveId: 1n };
  expect(simulate(rows, p, action).after.healthFactor).toBe((WAD * 9n) / 10n);
  expect(simulate(rows, p, { ...action, enable: true }).after.healthFactor).toBe((WAD * 12n) / 10n);
});
it('rounds the shares minted by a native deposit down for the HF projection', () => {
  const c = market(1n);
  c.hub.totalAdded = 5_000_000n;
  const r = position(1n, 0n, 0n);
  r.hubAddedShares = 1_000_000n;
  const p = { reserves: [r] } as UserSpokePositions;
  expect(simulate([c], p, { type: 'supply', reserveId: 1n, amount: 4n, enable: true }).after.totalCollateralValue).toBe(3n);
});

it('replays legacy sparse share reads without accepting malformed trailing results', async () => {
  const { parseUserStage2 } = await import('protocol/reads/userPositions');
  const ctx = { chainId: 1, user: zeroAddress, spoke: zeroAddress, nativeTokenGateway: zeroAddress };
  const list = [market(0n), market(1n), market(2n)];
  const s1 = {
    account: {},
    gatewayApproved: false,
    positions: [0n, 2n, 0n].map((suppliedShares) => ({ suppliedShares, premiumShares: 0n, premiumOffsetRay: 0n, drawnShares: 0n })),
    status: list.map(() => ({ usingAsCollateral: false, borrowing: false })),
    supplied: [0n, 2n, 0n],
    drawnDebt: [0n, 0n, 0n],
    premiumDebt: [0n, 0n, 0n]
  } as any;
  const read = (suffix: bigint[]) =>
    parseUserStage2(
      ctx,
      list,
      s1,
      [...list.flatMap((m) => [m.dynamic, 0n, 0n, 0n]), ...suffix].map((result) => ({
        status: 'success' as const,
        result: typeof result === 'bigint' ? result : { ...result, liquidationFee: 0, maxLiquidationBonus: 0 }
      }))
    ).reserves.map((x) => x.hubAddedShares);
  expect(read([])).toEqual([undefined, undefined, undefined]);
  expect(read([52n])).toEqual([undefined, 52n, undefined]);
  expect(read([3n, 52n, 1n])).toEqual([3n, 52n, 1n]);
  expect(() => read([52n, 1n])).toThrow();
  expect(() => read([3n, 52n, 1n, 4n])).toThrow();
});

it('does not interpret a truncated live multicall as a legacy fixture', async () => {
  const { fetchUserPositions } = await import('protocol/reads/fetch');
  const ctx = { chainId: 1, user: zeroAddress, spoke: zeroAddress, nativeTokenGateway: zeroAddress };
  const list = [market(0n), market(1n)];
  const row = {
    riskPremium: 0n,
    avgCollateralFactor: 0n,
    healthFactor: 0n,
    totalCollateralValue: 0n,
    totalDebtValueRay: 0n,
    activeCollateralCount: 0n,
    borrowCount: 0n
  };
  const batches = [
    [
      row,
      false,
      ...list.flatMap(() => [
        { suppliedShares: 1n, premiumShares: 0n, premiumOffsetRay: 0n, drawnShares: 0n, dynamicConfigKey: 0 },
        [false, false],
        1n,
        [0n, 0n]
      ])
    ],
    list.flatMap(() => [{ collateralFactor: 0, liquidationFee: 0, maxLiquidationBonus: 0 }, 1n, 0n, 0n])
  ];
  await expect(
    fetchUserPositions({ multicall: async () => batches.shift()!.map((result) => ({ status: 'success', result })) }, ctx, list)
  ).rejects.toThrow(/incomplete/i);
});
