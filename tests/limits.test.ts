import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { actionLimit, maxLeavesInterest, NATIVE_GAS_RESERVE, sendsWholePosition } from '../src/features/actions/limits';
import { reserveTotalDebt } from '../src/protocol/math/account';
import { buildTxPlan, repayApprovalAmount } from '../src/protocol/writes';
import { decodeFunctionData, type Address } from 'viem';
import { erc20Abi } from '../src/abi';
import type { SpokeMarket, UserReserve } from '../src/protocol/types';

// The Ethereum main-spoke snapshot carries the markets these tests use (WETH, USDC, USDT); other fixtures may not.
const fixtureFile = readdirSync(join(__dirname, 'fixtures')).find((f) => f.endsWith('.json') && f.includes('main_spoke'))!;
const fx = JSON.parse(readFileSync(join(__dirname, 'fixtures', fixtureFile), 'utf8'));
type RawMarket = { symbol: string; reserve: { reserveId: string }; hub: { drawnIndex: string; liquidity: string }; supplyCapRemaining: string | null };
const revive = (m: RawMarket): SpokeMarket =>
  ({
    ...m,
    reserve: { ...m.reserve, reserveId: BigInt(m.reserve.reserveId) },
    hub: { ...m.hub, drawnIndex: BigInt(m.hub.drawnIndex), liquidity: BigInt(m.hub.liquidity) },
    supplyCapRemaining: m.supplyCapRemaining === null ? null : BigInt(m.supplyCapRemaining),
    dynamic: { collateralFactor: 8300n, maxLiquidationBonus: 10500n, liquidationFee: 1000n }
  }) as unknown as SpokeMarket;
const market = (symbol: string) => revive((fx.markets as RawMarket[]).find((m) => m.symbol === symbol)!);
const weth = market('WETH');
const usdc = market('USDC');
const RAY = 10n ** 27n;
const ur = (m: SpokeMarket, walletBalance: bigint, drawnShares = 0n, supplied = 0n): UserReserve =>
  ({
    reserveId: m.reserve.reserveId,
    allowance: 0n,
    walletBalance,
    supplied,
    usingAsCollateral: false,
    borrowing: drawnShares > 0n,
    position: { drawnShares, premiumShares: 0n, premiumOffsetRay: 0n, suppliedShares: 0n, dynamicConfigKey: 0 },
    collateralAssets: 0n,
    drawnDebt: 0n,
    premiumDebtRay: 0n,
    userDynamic: m.dynamic
  }) as UserReserve;
const capped = (m: SpokeMarket, wallet: bigint) =>
  m.supplyCapRemaining === null || wallet < m.supplyCapRemaining ? wallet : m.supplyCapRemaining;

// The form opens with its native switch on (useNative = true) for every market, and only a wrapped-native market pays in
// the native coin: any other token (a Coinbase stock token, USDC) is limited by its own wallet balance.
describe('actionLimit: the wallet balance a deposit or a repayment may use', () => {
  it('deposit of a token that is not wrapped native: its wallet balance, with the native switch on', () => {
    const wallet = 1_500_000n; // 1.5 USDC
    const limit = actionLimit({ kind: 'supply', market: usdc, userReserve: ur(usdc, wallet), useNative: true, isWrappedNative: false, gasTokenReserve: 0n, nativeBalance: 0n });
    expect(limit.blocked).toBeUndefined();
    expect(limit.label).toBe('Wallet balance');
    expect(limit.max).toBe(capped(usdc, wallet));
    expect(limit.max).toBeGreaterThan(0n);
  });

  it('deposit of a token that is not wrapped native ignores the native balance', () => {
    const wallet = 2_000_000n;
    const limit = actionLimit({ kind: 'supply', market: usdc, userReserve: ur(usdc, wallet), useNative: true, isWrappedNative: false, gasTokenReserve: 0n, nativeBalance: 10n ** 18n });
    expect(limit.max).toBe(capped(usdc, wallet));
  });

  it('repayment of a token that is not wrapped native: the smaller of the debt and its wallet balance', () => {
    const drawnShares = (3_000_000n * RAY) / usdc.hub.drawnIndex; // ≈ 3 USDC of debt
    const debt = reserveTotalDebt(drawnShares, usdc.hub.drawnIndex, 0n);
    expect(debt).toBeGreaterThan(0n);
    const wallet = 1_000_000n; // 1 USDC, less than the debt
    const limit = actionLimit({ kind: 'repay', market: usdc, userReserve: ur(usdc, wallet, drawnShares), useNative: true, isWrappedNative: false, gasTokenReserve: 0n, nativeBalance: 0n });
    expect(limit.blocked).toBeUndefined();
    expect(limit.max).toBe(wallet < debt ? wallet : debt);
    expect(limit.label).toBe('Wallet balance');
  });

  it('wrapped native with the native switch on: the native balance less the gas reserve', () => {
    const native = 10n ** 18n;
    const limit = actionLimit({ kind: 'supply', market: weth, userReserve: ur(weth, 0n), useNative: true, isWrappedNative: true, gasTokenReserve: 0n, nativeBalance: native });
    expect(limit.max).toBe(capped(weth, native - NATIVE_GAS_RESERVE));
  });

  it("wrapped native with the native switch off: the wrapped token's wallet balance", () => {
    const wallet = 3n * 10n ** 17n;
    const limit = actionLimit({ kind: 'supply', market: weth, userReserve: ur(weth, wallet), useNative: false, isWrappedNative: true, gasTokenReserve: 0n, nativeBalance: 10n ** 18n });
    expect(limit.max).toBe(capped(weth, wallet));
  });
});

// The chain's gas balance behind an ERC-20 interface (Arc USDC) pays for the transaction too: a deposit or a repayment of
// it keeps the chain's reserve for gas. Any other token passes 0n.
describe('actionLimit: a token that is also the gas balance keeps the gas reserve', () => {
  it('deposit of the gas token: its balance less the reserve', () => {
    const limit = actionLimit({ kind: 'supply', market: usdc, userReserve: ur(usdc, 5_000_000n), useNative: true, isWrappedNative: false, gasTokenReserve: 100_000n, nativeBalance: 0n });
    expect(limit.max).toBe(capped(usdc, 4_900_000n));
  });

  it('a gas-token balance below the reserve leaves nothing to spend', () => {
    const limit = actionLimit({ kind: 'supply', market: usdc, userReserve: ur(usdc, 50_000n), useNative: true, isWrappedNative: false, gasTokenReserve: 100_000n, nativeBalance: 0n });
    expect(limit.max).toBe(0n);
  });
});

// Max takes the whole position (the protocol's full-amount repayment or withdrawal) only when, at the click, the limit
// is the whole position; a Max bounded by the wallet, the hub's liquidity or the health factor fills and sends exactly
// the amount shown.
describe('actionLimit: Max is the whole position only when the limit is', () => {
  const drawnShares = (3_000_000n * RAY) / usdc.hub.drawnIndex; // ≈ 3 USDC of debt
  const debt = reserveTotalDebt(drawnShares, usdc.hub.drawnIndex, 0n);
  const limitFor = (kind: 'repay' | 'withdraw' | 'supply' | 'borrow', reserve: UserReserve) =>
    actionLimit({ kind, market: usdc, userReserve: reserve, useNative: true, isWrappedNative: false, gasTokenReserve: 0n, nativeBalance: 0n });

  it('repayment the wallet bounds: not whole', () => {
    expect(limitFor('repay', ur(usdc, 1_000_000n, drawnShares)).wholeOnMax).toBe(false);
  });

  it('repayment the wallet covers with the buffer the plan approves: whole', () => {
    // Max on the whole debt approves repayApprovalAmount(debt) (native: sends it as the value) and repays the debt found
    // in the block: the wallet has to hold that buffer, or one unit of interest fails the repayment after the approval.
    const limit = limitFor('repay', ur(usdc, repayApprovalAmount(debt), drawnShares));
    expect(limit.max).toBe(debt);
    expect(limit.wholeOnMax).toBe(true);
  });

  it('repayment the wallet covers without the buffer: not whole (Max sends exactly the debt shown)', () => {
    const limit = limitFor('repay', ur(usdc, debt, drawnShares));
    expect(limit.max).toBe(debt);
    expect(limit.wholeOnMax).toBe(false);
  });

  it("withdrawal bounded by the hub's liquidity: not whole", () => {
    expect(limitFor('withdraw', ur(usdc, 0n, 0n, usdc.hub.liquidity + 1_000_000n)).wholeOnMax).toBe(false);
  });

  it('withdrawal of the whole supply: whole', () => {
    const limit = limitFor('withdraw', ur(usdc, 0n, 0n, 2_000_000n));
    expect(limit.max).toBe(2_000_000n);
    expect(limit.wholeOnMax).toBe(true);
  });

  it('deposits and borrows: never whole', () => {
    expect(limitFor('supply', ur(usdc, 1_000_000n)).wholeOnMax).toBe(false);
    expect(limitFor('borrow', ur(usdc, 0n)).wholeOnMax).toBe(false);
  });
});

// Max may send the protocol's whole-position amount (MAX_UINT256) only while the field still covers the whole position
// within the 0.1 % buffer the plan adds: interest accrued since the click is settled; a position that grew more (another
// borrow, another deposit) or a Max that was bounded by the wallet sends exactly the field.
describe('sendsWholePosition: the field still covers the whole position', () => {
  const drawnShares = (100_000_000n * RAY) / usdc.hub.drawnIndex; // ≈ 100 USDC of debt
  const debt = reserveTotalDebt(drawnShares, usdc.hub.drawnIndex, 0n);
  const repayLimit = (wallet: bigint, shares = drawnShares) =>
    actionLimit({ kind: 'repay', market: usdc, userReserve: ur(usdc, wallet, shares), useNative: true, isWrappedNative: false, gasTokenReserve: 0n, nativeBalance: 0n });

  it('Max on the whole debt, interest accrued since the click (< 0.1 %): whole', () => {
    const limit = repayLimit(10n ** 9n, drawnShares + drawnShares / 2000n); // the debt grew by 0.05 %
    expect(sendsWholePosition('repay', true, limit, debt)).toBe(true);
  });

  it('Max on the whole debt, then another borrow raised the debt by 10 %: exactly the field', () => {
    const limit = repayLimit(10n ** 9n, drawnShares + drawnShares / 10n);
    expect(sendsWholePosition('repay', true, limit, debt)).toBe(false);
  });

  it('Max bounded by the wallet, then the wallet grew: exactly the field', () => {
    const limit = repayLimit(10n ** 9n);
    expect(sendsWholePosition('repay', true, limit, 1_000_000n)).toBe(false);
  });

  it('Max on the whole debt, then another repayment cut the debt to a quarter: exactly the field (Max again to repay the rest)', () => {
    const limit = repayLimit(10n ** 9n, drawnShares / 4n);
    expect(sendsWholePosition('repay', true, limit, debt)).toBe(false);
  });

  it('a typed amount, deposits and borrows: never', () => {
    const limit = repayLimit(10n ** 9n);
    expect(sendsWholePosition('repay', false, limit, debt)).toBe(false);
    expect(sendsWholePosition('supply', true, { max: 5n, label: '', wholeOnMax: true }, 5n)).toBe(false);
    expect(sendsWholePosition('borrow', true, { max: 5n, label: '', wholeOnMax: true }, 5n)).toBe(false);
  });

  it('a whole repayment sends the current debt, so the approval buffers the debt of the moment, not of the click', () => {
    const grown = drawnShares + drawnShares / 2000n;
    const reserve = ur(usdc, 10n ** 9n, grown);
    const limit = repayLimit(10n ** 9n, grown);
    expect(sendsWholePosition('repay', true, limit, debt)).toBe(true);
    const plan = buildTxPlan({ kind: 'repay', market: usdc, user: '0x1111111111111111111111111111111111111111' as Address, amount: limit.max, max: true, nativeTokenGateway: '0x2222222222222222222222222222222222222222' as Address, userReserve: reserve });
    expect(decodeFunctionData({ abi: erc20Abi, data: plan.steps[0].request.data }).args).toEqual([usdc.spoke, repayApprovalAmount(limit.max)]);
  });

  it('Max on the whole supply: whole while the supply grew by yield only, exactly the field after a new deposit', () => {
    const at = (supplied: bigint) =>
      actionLimit({ kind: 'withdraw', market: usdc, userReserve: ur(usdc, 0n, 0n, supplied), useNative: false, isWrappedNative: false, gasTokenReserve: 0n, nativeBalance: 0n });
    expect(sendsWholePosition('withdraw', true, at(2_000_100n), 2_000_000n)).toBe(true);
    expect(sendsWholePosition('withdraw', true, at(4_000_000n), 2_000_000n)).toBe(false);
  });
});

// Ethereum USDT refuses to change a non-zero allowance to another non-zero value: the plan resets it to zero first.
describe('buildTxPlan: an allowance USDT cannot change in one step is reset first', () => {
  const usdt = market('USDT');
  const user = '0x1111111111111111111111111111111111111111' as Address;
  const gateway = '0x2222222222222222222222222222222222222222' as Address;
  const withAllowance = (m: SpokeMarket, allowance: bigint) => ({ ...ur(m, 10n ** 9n), allowance });
  const approvals = (m: SpokeMarket, allowance: bigint) =>
    buildTxPlan({ kind: 'supply', market: m, user, amount: 10_000_000n, nativeTokenGateway: gateway, userReserve: withAllowance(m, allowance) })
      .steps.filter((s) => s.kind === 'approve')
      .map((s) => decodeFunctionData({ abi: erc20Abi, data: s.request.data }).args);

  it('USDT with a smaller non-zero allowance: approve 0, then the amount', () => {
    expect(approvals(usdt, 5_000_000n)).toEqual([[usdt.spoke, 0n], [usdt.spoke, 10_000_000n]]);
  });

  it('USDT with no allowance: one approval', () => {
    expect(approvals(usdt, 0n)).toEqual([[usdt.spoke, 10_000_000n]]);
  });

  it('another token with a smaller allowance: one approval', () => {
    expect(approvals(usdc, 5_000_000n)).toEqual([[usdc.spoke, 10_000_000n]]);
  });
});

// When the wallet holds the debt but not the 0.1 % the whole-debt plan approves, Max sends exactly the debt shown; the
// interest accrued until the block then stays, and the form says so under the amount.
describe('maxLeavesInterest: Max on the debt without the buffer is disclosed', () => {
  const drawnShares = (100_000_000n * RAY) / usdc.hub.drawnIndex;
  const debt = reserveTotalDebt(drawnShares, usdc.hub.drawnIndex, 0n);
  const repayLimit = (wallet: bigint) =>
    actionLimit({ kind: 'repay', market: usdc, userReserve: ur(usdc, wallet, drawnShares), useNative: true, isWrappedNative: false, gasTokenReserve: 0n, nativeBalance: 0n });

  it('the wallet holds exactly the debt: disclosed', () => {
    expect(maxLeavesInterest('repay', true, repayLimit(debt), debt)).toBe(true);
  });

  it('the wallet holds the debt and the buffer: whole, nothing to disclose', () => {
    expect(maxLeavesInterest('repay', true, repayLimit(repayApprovalAmount(debt)), debt)).toBe(false);
  });

  it('the wallet is below the debt, a typed amount, or another action: nothing to disclose', () => {
    expect(maxLeavesInterest('repay', true, repayLimit(debt / 2n), debt / 2n)).toBe(false);
    expect(maxLeavesInterest('repay', false, repayLimit(debt), debt)).toBe(false);
    expect(maxLeavesInterest('withdraw', true, repayLimit(debt), debt)).toBe(false);
  });

  it('a Max that sends less than the debt (chosen on a smaller balance) is not told it settles: no note', () => {
    expect(maxLeavesInterest('repay', true, repayLimit(debt), debt / 10n)).toBe(false);
  });
});
