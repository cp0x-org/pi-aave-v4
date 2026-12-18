import { simulateBlocks } from 'viem/actions';
import { HttpRequestError, TimeoutError, WebSocketRequestError, parseEventLogs, type Hash, type Address, type PublicClient } from 'viem';
import { spokeAbi } from 'abi';
import { base } from 'viem/chains';
import { estimateL1Fee } from 'viem/op-stack';
import { simulationFailure, temporaryHttpStatus } from 'config/rpcChains';
import { getChainInfo } from 'config/chains';
import { getDeployment, getSpoke } from 'config/deployments';
import { fetchSpokeMarkets, fetchUserPositions } from 'protocol/reads';
import { repayment, simulate } from 'protocol/math/simulate';
import { reserveTotalDebt } from 'protocol/math/account';
import { WAD } from 'protocol/math/units';
import type { SpokeMarket, UserSpokePositions } from 'protocol/types';
import { buildTxPlan, repayApprovalAmount, type TxPlan } from 'protocol/writes';
import { actionLimit, firstCollateralSupply, requiredHealthFactor, repaymentQuote } from './limits';

type Context = { markets: SpokeMarket[]; positions: UserSpokePositions };
const bufferedGas = (n: bigint) => (n * 130n + 99n) / 100n;

export function planCost(plan: TxPlan, start: number, gas: bigint[], price: bigint, l1: bigint[]) {
  const remaining = plan.steps.slice(start);
  if (
    price <= 0n ||
    !remaining.length ||
    remaining.length !== gas.length ||
    gas.length !== l1.length ||
    gas.some((x) => x <= 0n) ||
    l1.some((x) => x < 0n)
  )
    throw Error('Incomplete network fee estimate');
  const { market, kind, amount, max } = plan.input;
  const gasToken = getChainInfo(market.chainId)?.gasToken;
  let required = 0n;
  for (const [i, step] of remaining.entries()) {
    required += gas[i] * price + l1[i] + (step.request.value ?? 0n);
    if (
      step.kind === 'action' &&
      (kind === 'repay' || kind === 'supply') &&
      gasToken &&
      gasToken.address.toLowerCase() === market.reserve.underlying.toLowerCase()
    ) {
      const spend = kind === 'repay' && max ? repayApprovalAmount(amount) : amount;
      required += spend * 10n ** BigInt(18 - market.reserve.decimals);
    }
  }
  return required;
}

export function checkRemaining(plan: TxPlan, start: number, context: Context, nativeBalance: bigint, mintedShares?: bigint) {
  const { input } = plan;
  const { positions, markets } = context;
  const { kind, amount, user } = input;
  const id = input.market.reserve.reserveId;
  const m = markets.find((r) => r.reserve.reserveId === id);
  const r = positions.reserves.find((r) => r.reserveId === id);
  if (
    !m ||
    !r ||
    m.chainId !== input.market.chainId ||
    positions.chainId !== m.chainId ||
    m.spoke.toLowerCase() !== input.market.spoke.toLowerCase() ||
    positions.spoke.toLowerCase() !== m.spoke.toLowerCase() ||
    user.toLowerCase() !== positions.user.toLowerCase() ||
    m.reserve.underlying.toLowerCase() !== input.market.reserve.underlying.toLowerCase()
  )
    throw Error('Market or wallet changed. Review the position.');
  const step = plan.steps[start];
  if (kind === 'collateral' || step.kind === 'collateral') {
    const enable = step.kind === 'collateral' || !!input.enable;
    if (step.kind === 'collateral' && (!mintedShares || r.position.suppliedShares !== mintedShares))
      throw Error('Deposit balance changed. Check the position before enabling collateral.');
    if (r.usingAsCollateral === enable || (enable && (!r.supplied || m.dynamic.collateralFactor <= 0n)))
      throw Error('Review the current collateral setting.');
    if (!enable && simulate(markets, positions, { type: 'collateral', enable, reserveId: id }).after.healthFactor < WAD)
      throw Error('Disabling collateral would drop the health factor below 1.');
    return;
  }
  if (kind === 'supply' && !!input.enableCollateralAfterSupply !== firstCollateralSupply(m, r))
    throw Error('Collateral eligibility changed. Review the deposit.');
  const chain = getChainInfo(m.chainId);
  if (!chain) throw Error('Unsupported network');
  const native = !!input.useNative;
  const underlying = m.reserve.underlying.toLowerCase();
  if (native && underlying !== chain.wrappedNative?.toLowerCase()) throw Error('Payment asset changed.');
  const pays = kind === 'supply' || kind === 'repay';
  if (pays && !native && r.allowanceUnavailable) throw Error('Approval unavailable. Refresh the position.');
  const limit = actionLimit({
    market: m,
    kind,
    userReserve: r,
    useNative: native,
    isWrappedNative: native,
    nativeBalance,
    gasTokenReserve: chain.gasToken?.address.toLowerCase() === underlying ? chain.gasToken.reserve : 0n,
    context,
    account: positions.account
  });
  if (limit.blocked) throw Error(limit.blocked);
  if (amount <= 0n) throw Error('Enter a positive amount.');
  if (kind === 'repay' && input.max) {
    const quote = repaymentQuote(limit, amount, true);
    if (quote.blocked) throw Error(quote.blocked);
  } else if (amount > limit.max) throw Error('Available amount changed. Review the position.');
  if (kind === 'repay' && repayment(r.position.drawnShares, m.hub.drawnIndex, r.premiumDebtRay, amount).ineffective && !input.max)
    throw Error('This amount would spend tokens without reducing principal.');
  const minimum = requiredHealthFactor(kind, r.usingAsCollateral);
  if (minimum) {
    const after = simulate(markets, positions, { type: kind, reserveId: id, amount }).after;
    if (after.healthFactor < minimum) throw Error('Health factor would fall below 1.01.');
  }
  // Rebuilding detects a new allowance, a missing gateway approval or a reset required by USDT.
  const fresh = buildTxPlan({ ...input, market: m, userReserve: r, gatewayApproved: positions.gatewayApproved });
  const remaining = plan.steps.slice(start);
  if (
    fresh.steps.length !== remaining.length ||
    fresh.steps.some(({ request: a }, i) => {
      const b = remaining[i].request;
      return a.to !== b.to || a.value !== b.value || a.data !== b.data;
    })
  )
    throw Error('Approval or operation changed. Review the remaining steps.');
}

async function readContext(client: PublicClient, plan: TxPlan, block: bigint) {
  const { market, user } = plan.input;
  const { chainId, spoke } = market;
  const dep = getDeployment(chainId);
  const config = getSpoke(chainId, spoke);
  if (!config || !dep) throw Error('Missing market configuration');
  const knownSymbols = Object.fromEntries(Object.entries(dep.assets).map(([key, a]) => [key, a.symbol]));
  const markets = await fetchSpokeMarkets(client, { chainId, spoke, oracle: config.oracle, knownSymbols }, block);
  const positions = await fetchUserPositions(client, { chainId, spoke, user, nativeTokenGateway: dep.nativeTokenGateway }, markets, block);
  for (const r of positions.reserves) {
    const m = markets.find((v) => v.reserve.reserveId === r.reserveId);
    if (
      !m ||
      !m.price ||
      r.premiumDebt === undefined ||
      r.drawnDebt + r.premiumDebt !== reserveTotalDebt(r.position.drawnShares, m.hub.drawnIndex, r.premiumDebtRay)
    )
      throw Error('Position data is inconsistent. Refresh and try again.');
  }
  return { markets, positions };
}

function rpcCode(error: unknown) {
  let cause = error;
  while (cause && typeof cause === 'object') {
    if ('code' in cause && typeof cause.code === 'number') return cause.code;
    cause = 'cause' in cause ? cause.cause : undefined;
  }
  return undefined;
}

// viem's general fallback can report only the last error. Inspect each simulation result independently.
async function simulateSequence(client: PublicClient, params: Parameters<PublicClient['simulateBlocks']>[0]) {
  const children =
    client.transport?.type === 'fallback'
      ? (client.transport.transports as Array<{ request: PublicClient['request']; config: { type: string } }>)
      : undefined;
  if (client.transport?.type === 'fallback' && !children?.length) throw Error('No simulation provider available.');
  let outage = false;
  for (const child of children ?? [undefined]) {
    if (child?.config.type === 'fallback') throw Error('Nested fallback cannot verify the plan.');
    try {
      return child ? await simulateBlocks({ ...client, request: child.request }, params) : await client.simulateBlocks(params);
    } catch (error) {
      const code = rpcCode(error);
      if (code !== undefined) {
        const kind = simulationFailure(code);
        if (kind === 'stop') throw error;
        if (kind === 'outage') outage = true;
        continue;
      }
      // Losing connectivity does not prove the method is unavailable. A later successful
      // simulation can resolve it, but an unsupported-method response cannot.
      let cause: unknown = error;
      while (
        cause instanceof Error &&
        !(cause instanceof HttpRequestError || cause instanceof TimeoutError || cause instanceof WebSocketRequestError)
      ) {
        cause = cause.cause;
      }
      if (!(cause instanceof Error)) throw error;
      if (cause instanceof HttpRequestError) {
        // No response (fetch failed), or an explicitly transient gateway response.
        // Do not override a hidden JSON-RPC result from a third-party batched transport.
        if (cause.status === undefined) {
          if (!(cause.cause instanceof TypeError)) throw error;
        } else {
          if (!temporaryHttpStatus(cause.status)) throw error;
          if (Array.isArray(cause.body) && (!cause.headers?.get('content-type')?.startsWith('text/') || !cause.details?.startsWith('"')))
            throw error;
        }
      }
      outage = true;
    }
  }
  if (outage) throw Error('Plan simulation was unavailable. Check your RPC connection.');
  return null;
}

// Each dependent call gets a provisional budget when the node lacks sequential simulation.
// The current step always needs its own successful estimate after any prior confirmations.
const PROVISIONAL_GAS = 1_000_000n;
async function gasForSteps(client: PublicClient, plan: TxPlan, start: number, owner: Address) {
  const calls = plan.steps.slice(start).map(({ request }) => ({ ...request, account: owner }));
  const gas = [bufferedGas(await client.estimateGas(calls[0]))];
  if (calls.length > 1) {
    const params = { blocks: [{ calls }], validation: false };
    const result = await simulateSequence(client, params);
    if (result === null) gas.push(...calls.slice(1).map(() => PROVISIONAL_GAS));
    else {
      const simulated = result[0]?.calls;
      if (!simulated || simulated.length !== calls.length || simulated.some((c) => c.status !== 'success' || !c.gasUsed || c.gasUsed <= 0n))
        throw Error('Plan simulation failed. No signature requested.');
      gas.push(...simulated.slice(1).map((c) => bufferedGas(c.gasUsed)));
    }
  }
  return gas;
}

export async function preflight(client: PublicClient, plan: TxPlan, start: number, owner: Address, previousHash?: Hash) {
  const { input } = plan;
  if (client.chain?.id !== input.market.chainId || owner.toLowerCase() !== input.user.toLowerCase()) throw Error('Wallet context changed.');
  const [gas, fees, l1] = await Promise.all([
    gasForSteps(client, plan, start, owner),
    client.estimateFeesPerGas().catch(async (error) => {
      if (error?.name !== 'Eip1559FeesNotSupportedError') throw error;
      return { gasPrice: await client.getGasPrice() };
    }),
    Promise.all(
      plan.steps
        .slice(start)
        .map(({ request }) => (input.market.chainId === 8453 ? estimateL1Fee(client, { ...request, chain: base, account: owner }) : 0n))
    )
  ]);
  const price = 'maxFeePerGas' in fees ? fees.maxFeePerGas : fees.gasPrice;
  const required = planCost(plan, start, gas, price, l1);
  let mintedShares: bigint | undefined;
  if (plan.steps[start].kind === 'collateral') {
    if (!previousHash) throw Error('Check the deposit receipt before enabling collateral.');
    const receipt = await client.getTransactionReceipt({ hash: previousHash });
    const logs = parseEventLogs({ abi: spokeAbi, logs: receipt.logs, eventName: 'Supply' }).filter(
      (log) =>
        log.address.toLowerCase() === input.market.spoke.toLowerCase() &&
        log.args.user.toLowerCase() === owner.toLowerCase() &&
        log.args.reserveId === input.market.reserve.reserveId &&
        log.args.suppliedAmount === input.amount
    );
    if (receipt.status !== 'success' || receipt.transactionHash !== previousHash || logs.length !== 1)
      throw Error('Unverified deposit receipt.');
    mintedShares = logs[0].args.suppliedShares;
  }
  const block = await client.getBlockNumber({ cacheTime: 0 });
  const [context, native] = await Promise.all([
    readContext(client, plan, block),
    client.getBalance({ address: owner, blockNumber: block })
  ]);
  if (native < required) throw Error('Insufficient balance for this transaction and remaining network fees.');
  checkRemaining(plan, start, context, native, mintedShares);
  return { gas: gas[0], fees };
}
