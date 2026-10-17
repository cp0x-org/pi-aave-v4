/**
 * End-to-end check of the transaction plans against a local anvil fork of Ethereum mainnet.
 *   anvil --fork-url <rpc> --port 8545 --chain-id 1
 *   pnpm tsx scripts/fork-smoke.ts
 * Uses anvil's default account #0 and impersonates a USDC holder to fund it.
 */
import { createPublicClient, createWalletClient, formatUnits, http, parseUnits, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { mainnet } from 'viem/chains';
import { erc20Abi, spokeAbi } from '../src/abi';
import { getDeployment } from '../src/config/deployments';
import { fetchSpokeMarkets, fetchUserPositions } from '../src/protocol/reads';
import { spokeContext } from '../src/hooks/useSpokeMarkets';
import { buildTxPlan, type ActionInput, type TxPlan } from '../src/protocol/writes';
import { computeAccount, reserveTotalDebt } from '../src/protocol/math/account';
import { accountInputs } from '../src/protocol/math/simulate';
import { formatHealthFactor } from '../src/utils/format';

const RPC = process.env.FORK_RPC ?? 'http://127.0.0.1:8545';
const USDC_WHALE = (process.env.FORK_WHALE ?? '0x28C6c06298d514Db089934071355E5743bf21d60') as Address; // Binance 14 — any USDC holder works on a fork
const account = privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80');
const pub = createPublicClient({ chain: mainnet, transport: http(RPC) });
const wallet = createWalletClient({ account, chain: mainnet, transport: http(RPC) });
const dep = getDeployment(1)!;
const spoke = dep.spokes.find((s) => s.key === 'MAIN_SPOKE')!;
const ctx = spokeContext(1, spoke);

async function send(plan: TxPlan) {
  for (const step of plan.steps) {
    await pub.call({ account: account.address, to: step.request.to, data: step.request.data, value: step.request.value });
    const hash = await wallet.sendTransaction({ to: step.request.to, data: step.request.data, value: step.request.value });
    const r = await pub.waitForTransactionReceipt({ hash });
    if (r.status !== 'success') throw new Error(`${step.label} reverted`);
    console.log(`   ✓ ${step.label} (${hash.slice(0, 10)}…, gas ${r.gasUsed})`);
  }
}

async function state(label: string) {
  const markets = await fetchSpokeMarkets(pub, ctx);
  const pos = await fetchUserPositions(pub, { chainId: 1, spoke: spoke.address, user: account.address, nativeTokenGateway: dep.nativeTokenGateway }, markets);
  const acc = computeAccount(accountInputs(markets, pos));
  const onchain = pos.account;
  const lines = pos.reserves
    .filter((r) => r.supplied > 0n || r.borrowing)
    .map((r) => {
      const m = markets.find((x) => x.reserve.reserveId === r.reserveId)!;
      const debt = reserveTotalDebt(r.position.drawnShares, m.hub.drawnIndex, r.premiumDebtRay);
      return `${m.symbol}: supplied ${formatUnits(r.supplied, m.reserve.decimals)}${r.usingAsCollateral ? ' (collateral)' : ''}, debt ${formatUnits(debt, m.reserve.decimals)}`;
    });
  console.log(`== ${label}: HF ${formatHealthFactor(onchain.healthFactor)} (ours ${formatHealthFactor(acc.healthFactor)}), premium ${onchain.riskPremium} bps`);
  for (const l of lines) console.log('   ' + l);
  if (acc.healthFactor !== onchain.healthFactor) throw new Error('HF mismatch between computeAccount and getUserAccountData');
  return { markets, pos };
}

async function main() {
  const id = await pub.getChainId();
  if (id !== 1) throw new Error(`fork chain id ${id}`);
  const markets0 = await fetchSpokeMarkets(pub, ctx);
  const usdc = markets0.find((m) => m.symbol === 'USDC')!;
  const weth = markets0.find((m) => m.symbol === 'WETH')!;
  const usdg = markets0.find((m) => m.symbol === 'USDG')!;

  // fund with USDC via impersonation
  await pub.request({ method: 'anvil_impersonateAccount' as never, params: [USDC_WHALE] as never });
  await pub.request({ method: 'anvil_setBalance' as never, params: [USDC_WHALE, '0x56BC75E2D63100000'] as never });
  const whale = createWalletClient({ account: USDC_WHALE, chain: mainnet, transport: http(RPC) });
  const fundHash = await whale.writeContract({ address: usdc.reserve.underlying, abi: erc20Abi, functionName: 'transfer', args: [account.address, parseUnits('20000', 6)] });
  await pub.waitForTransactionReceipt({ hash: fundHash });
  console.log('funded', formatUnits(await pub.readContract({ address: usdc.reserve.underlying, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] }), 6), 'USDC');

  const base = { user: account.address, nativeTokenGateway: dep.nativeTokenGateway } as const;
  const plan = async (input: Omit<ActionInput, 'user' | 'nativeTokenGateway' | 'userReserve' | 'gatewayApproved'>) => {
    const { markets, pos } = await state(`before ${input.kind} ${input.market.symbol}${input.useNative ? ' (native)' : ''}`);
    const market = markets.find((m) => m.reserve.reserveId === input.market.reserve.reserveId)!;
    const ur = pos.reserves.find((r) => r.reserveId === market.reserve.reserveId);
    const p = buildTxPlan({ ...input, ...base, market, userReserve: ur, gatewayApproved: pos.gatewayApproved });
    console.log(`-- ${p.summary}: ${p.steps.map((s) => s.kind).join(' → ')}`);
    await send(p);
  };

  // 1. supply 10,000 USDC (approve → supply → enable collateral)
  await plan({ kind: 'supply', market: usdc, amount: parseUnits('10000', 6), enableCollateralAfterSupply: true });
  // 2. supply 2 ETH natively (setUserPositionManager → supplyAsCollateralNative)
  await plan({ kind: 'supply', market: weth, amount: parseUnits('2', 18), useNative: true, enableCollateralAfterSupply: true });
  // 3. borrow 3,000 USDG
  await plan({ kind: 'borrow', market: usdg, amount: parseUnits('3000', 6) });
  // 4. borrow 0.5 ETH natively (gateway already approved → single step)
  await plan({ kind: 'borrow', market: weth, amount: parseUnits('0.5', 18), useNative: true });
  // 5. repay ETH debt in full natively
  {
    const { markets, pos } = await state('before repay WETH (native, max)');
    const m = markets.find((x) => x.symbol === 'WETH')!;
    const ur = pos.reserves.find((r) => r.reserveId === m.reserve.reserveId)!;
    const debt = reserveTotalDebt(ur.position.drawnShares, m.hub.drawnIndex, ur.premiumDebtRay);
    await send(buildTxPlan({ kind: 'repay', market: m, amount: debt, max: true, useNative: true, ...base, userReserve: ur, gatewayApproved: pos.gatewayApproved }));
  }
  // 6. repay USDG: fund USDG by swapping? no — repay partially from borrowed balance, then max with the remaining balance
  {
    const { markets, pos } = await state('before repay USDG');
    const m = markets.find((x) => x.symbol === 'USDG')!;
    const ur = pos.reserves.find((r) => r.reserveId === m.reserve.reserveId)!;
    await send(buildTxPlan({ kind: 'repay', market: m, amount: parseUnits('2999', 6), ...base, userReserve: ur, gatewayApproved: pos.gatewayApproved }));
  }
  // 7. withdraw max USDC (should be limited by remaining USDG debt — contract reverts if HF breaks, so withdraw half)
  {
    const { markets, pos } = await state('before withdraw USDC');
    const m = markets.find((x) => x.symbol === 'USDC')!;
    const ur = pos.reserves.find((r) => r.reserveId === m.reserve.reserveId)!;
    await send(buildTxPlan({ kind: 'withdraw', market: m, amount: parseUnits('5000', 6), ...base, userReserve: ur, gatewayApproved: pos.gatewayApproved }));
  }
  // 8. withdraw max ETH natively
  {
    const { markets, pos } = await state('before withdraw WETH (native, max)');
    const m = markets.find((x) => x.symbol === 'WETH')!;
    const ur = pos.reserves.find((r) => r.reserveId === m.reserve.reserveId)!;
    await send(buildTxPlan({ kind: 'withdraw', market: m, amount: ur.supplied, max: true, useNative: true, ...base, userReserve: ur, gatewayApproved: pos.gatewayApproved }));
  }
  await state('final');
  console.log('fork smoke: OK');
}

main().catch((e) => {
  console.error('fork smoke FAILED:', e);
  process.exit(1);
});
export type { Hex };
