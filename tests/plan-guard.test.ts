import { expect, it } from 'vitest';
import { zeroAddress } from 'viem';
import { buildTxPlan, describeError, type ActionInput } from 'protocol/writes';
import type { SpokeMarket, UserReserve } from 'protocol/types';
import { RAY } from 'protocol/math/units';

const market = {
  chainId: 5042,
  spoke: zeroAddress,
  symbol: 'USDC',
  reserve: { reserveId: 0n, decimals: 6, underlying: '0x3600000000000000000000000000000000000000' },
  hub: { drawnIndex: RAY },
  dynamic: { collateralFactor: 8000n },
  config: {},
  line: { active: true },
  supplyCapRemaining: null
} as unknown as SpokeMarket;
const position = {
  allowance: 0n,
  walletBalance: 9_000_000n,
  reserveId: 0n,
  usingAsCollateral: false,
  position: { drawnShares: 1_000_000n },
  premiumDebtRay: 0n
} as UserReserve;
const input: ActionInput = {
  market,
  kind: 'repay',
  amount: 1_000_000n,
  user: zeroAddress,
  userReserve: position,
  max: true,
  nativeTokenGateway: zeroAddress
};
it('binds the original Max intent to the plan so it can be checked after approval', () => {
  expect(buildTxPlan(input).input).toEqual(input);
});
it('reserves both Arc USDC paid and all remaining gas in native units', async () => {
  const { planCost } = await import('features/actions/planGuard');
  const plan = buildTxPlan(input);
  expect(planCost(plan, 0, [100n, 200n], 20n, [0n, 0n])).toBe(1001001000000006000n);
  expect(planCost(plan, 1, [200n], 40n, [0n])).toBe(1001001000000008000n);
  expect(() => planCost(plan, 0, [100n], 20n, [0n])).toThrow();
});
it('uses native value only once, includes L1 fee and refuses missing prices', async () => {
  const { planCost } = await import('features/actions/planGuard');
  const plan = buildTxPlan({ ...input, useNative: true, gatewayApproved: true, market: { ...market, chainId: 8453 } });
  expect(planCost(plan, 0, [100n], 20n, [725n])).toBe(1003726n);
  expect(() => planCost(plan, 0, [100n], 0n, [725n])).toThrow();
});
it('stops after approval if allowance, balance or debt changed, and never resends a deposit for a failed toggle', async () => {
  const { checkRemaining } = await import('features/actions/planGuard');
  const plan = buildTxPlan(input);
  const updated = { ...position, allowance: 1_001_001n };
  const make = (r: UserReserve) =>
    ({
      markets: [market],
      positions: { reserves: [r], user: zeroAddress, chainId: 5042, spoke: zeroAddress, gatewayApproved: false }
    }) as any;
  expect(() => checkRemaining(plan, 1, make(position), 10n ** 21n)).toThrow();
  expect(() => checkRemaining(plan, 1, make(updated), 10n ** 21n)).not.toThrow();
  expect(() => checkRemaining(plan, 1, make({ ...updated, walletBalance: 1_000_000n }), 10n ** 21n)).toThrow();
  expect(() =>
    checkRemaining(plan, 1, make({ ...updated, position: { ...updated.position, drawnShares: 1_002_000n } }), 10n ** 21n)
  ).toThrow();
  const deposit = buildTxPlan({ ...input, kind: 'supply', max: false, userReserve: updated, enableCollateralAfterSupply: true });
  expect(() => checkRemaining(deposit, 1, make({ ...updated, supplied: 0n }), 10n ** 21n)).toThrow();
  expect(() =>
    checkRemaining(
      deposit,
      1,
      make({ ...updated, supplied: 1_000_000n, position: { ...updated.position, suppliedShares: 999999n } }),
      10n ** 21n,
      999999n
    )
  ).not.toThrow();
});
it('tells users which step remains after supply was confirmed and collateral failed', async () => {
  const { partialSupply } = await import('features/actions/TxStepper');
  const completed = { status: 'done', step: { label: 'Supply' }, kind: 'action' } as const;
  const refused = { status: 'failed', step: { label: 'Enable as collateral' }, kind: 'collateral' } as const;
  expect(partialSupply([completed, refused])).toBe(true);
  expect(partialSupply([completed, { ...refused, status: 'unknown' }])).toBe(false);
  expect(partialSupply([{ ...completed, status: 'failed' }, refused])).toBe(false);
});

it('requires a new decision when an existing balance would become collateral after authorization', async () => {
  const { checkRemaining } = await import('features/actions/planGuard');
  const m = {
    ...market,
    chainId: 1,
    reserve: { ...market.reserve, underlying: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' as const },
    dynamic: { ...market.dynamic, collateralFactor: 8000n }
  };
  const empty = { ...position, supplied: 0n, position: { ...position.position, suppliedShares: 0n } };
  for (const useNative of [true, false]) {
    const plan = buildTxPlan({
      ...input,
      market: m,
      kind: 'supply',
      max: false,
      useNative,
      enableCollateralAfterSupply: true,
      userReserve: empty
    });
    const check = (supplied: bigint, factor = 8000n, active = false) => {
      const r = {
        ...empty,
        supplied,
        allowance: input.amount,
        usingAsCollateral: active,
        position: { ...empty.position, suppliedShares: supplied }
      };
      return checkRemaining(
        plan,
        1,
        {
          markets: [{ ...m, dynamic: { ...m.dynamic, collateralFactor: factor } }],
          positions: { reserves: [r], chainId: 1, user: zeroAddress, spoke: zeroAddress, gatewayApproved: true } as any
        },
        10n ** 20n
      );
    };
    expect(() => check(0n)).not.toThrow();
    expect(() => check(400n)).toThrow();
    expect(() => check(0n, 0n)).toThrow();
    expect(() => check(0n, 8000n, true)).toThrow();
  }
});
it('refuses explicit sequential failures and incomplete results before approving anything', async () => {
  const { preflight } = await import('features/actions/planGuard');
  const ok = { status: 'success', gasUsed: 100n };
  const next = { status: 'failure', gasUsed: 80n };
  const run = (calls: unknown[]) =>
    preflight(
      {
        chain: { id: 5042 },
        estimateGas: async () => 50000n,
        estimateFeesPerGas: async () => ({ maxFeePerGas: 2n }),
        simulateBlocks: async () => [{ calls }],
        getBlockNumber: async () => {
          throw Error('reached position checks');
        }
      } as any,
      buildTxPlan(input),
      0,
      zeroAddress
    );
  await expect(run([ok, next])).rejects.toThrow(/simulation/i);
  await expect(run([ok])).rejects.toThrow(/simulation/i);
  await expect(run([ok, ok])).rejects.toThrow(/reached position/);
});
it('refuses to auto-enable a balance including other deposits made during mining', async () => {
  const { checkRemaining } = await import('features/actions/planGuard');
  const m = { ...market, dynamic: { ...market.dynamic, collateralFactor: 8000n } };
  const deposit = buildTxPlan({
    ...input,
    market: m,
    kind: 'supply',
    max: false,
    userReserve: { ...position, allowance: 1_000_000n },
    enableCollateralAfterSupply: true
  });
  const ctx = {
    markets: [m],
    positions: {
      user: zeroAddress,
      chainId: 5042,
      spoke: zeroAddress,
      reserves: [{ ...position, supplied: 700n, position: { ...position.position, suppliedShares: 700n } }]
    }
  } as any;
  expect(() => checkRemaining(deposit, 1, ctx, 1000n, 500n)).toThrow();
  expect(() => checkRemaining(deposit, 1, ctx, 1000n, 700n)).not.toThrow();
});

it('does not turn an invalid simulation into unsupported when a fallback node lacks the method', async () => {
  const { createPublicClient, custom, fallback } = await import('viem');
  const { preflight } = await import('features/actions/planGuard');
  const rpc = (code: number) =>
    custom(
      {
        request: async () => {
          throw Object.assign(Error('bad rpc ' + code), { code });
        }
      },
      { retryCount: 0 }
    );
  const run = (codes: number[]) => {
    const client = createPublicClient({ transport: fallback(codes.map(rpc), { retryCount: 0 }) });
    const contact = {
      ...client,
      chain: { id: 5042 },
      estimateGas: async () => 35000n,
      estimateFeesPerGas: async () => ({ maxFeePerGas: 2n }),
      getBlockNumber: async () => {
        throw Error('reached position checks');
      }
    };
    return preflight(contact as any, buildTxPlan(input), 0, zeroAddress);
  };
  await expect(run([-32602, -32601])).rejects.not.toThrow(/reached position/);
  await expect(run([-32601, -32602])).rejects.not.toThrow(/reached position/);
  await expect(run([-32601, -32601])).rejects.toThrow(/reached position/);
});

it('uses a later successful HTTP simulation but never downgrades a network outage to provisional gas', async () => {
  const { createPublicClient, http, fallback } = await import('viem');
  const { preflight } = await import('features/actions/planGuard');
  const run = async (last: 'healthy' | 'unsupported' | 'revert') => {
    const seen: string[] = [];
    const node = (id: string) =>
      http('http://localhost:12345/' + id, {
        retryCount: 0,
        fetchFn: async (_, init) => {
          seen.push(id);
          if (id === 'a') return new Response('offline', { status: 503 });
          const req = JSON.parse(String(init?.body));
          const call = { status: '0x1', gasUsed: '0x12345', returnData: '0x', logs: [] };
          return Response.json({
            jsonrpc: '2.0',
            id: req.id,
            ...(last === 'unsupported'
              ? { error: { code: -32601, message: 'unsupported' } }
              : { result: [{ transactions: [], calls: [call, { ...call, status: last === 'healthy' ? '0x1' : '0x0' }] }] })
          });
        }
      });
    const client = createPublicClient({ transport: fallback([node('a'), node('b')], { retryCount: 0 }) });
    const contact = {
      ...client,
      chain: { id: 5042 },
      estimateGas: async () => 50000n,
      estimateFeesPerGas: async () => ({ maxFeePerGas: 2n }),
      getBlockNumber: async () => {
        throw Error('reached position checks');
      }
    };
    const outcome = await preflight(contact as any, buildTxPlan(input), 0, zeroAddress).catch((e: Error) => e.message);
    expect(seen).toEqual(['a', 'b']);
    return outcome;
  };
  expect(await run('healthy')).toBe('reached position checks');
  expect(await run('unsupported')).not.toBe('reached position checks');
  expect(await run('revert')).toMatch(/simulation failed/i);
});
it('interrupts a native plan if collateral activation became eligible during gateway approval', async () => {
  const { checkRemaining } = await import('features/actions/planGuard');
  const m = { ...market, chainId: 1, reserve: { ...market.reserve, underlying: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' as const } };
  const before = { ...position, supplied: 5n, position: { ...position.position, suppliedShares: 5n } };
  const plan = buildTxPlan({
    ...input,
    kind: 'supply',
    amount: 1000000n,
    max: false,
    market: m,
    useNative: true,
    enableCollateralAfterSupply: false,
    userReserve: before
  });
  const check = (r: UserReserve) =>
    checkRemaining(
      plan,
      1,
      { markets: [m], positions: { reserves: [r], chainId: 1, user: zeroAddress, spoke: zeroAddress, gatewayApproved: true } as any },
      10n ** 20n
    );
  expect(() => check(before)).not.toThrow();
  expect(() => check({ ...before, supplied: 0n, position: { ...before.position, suppliedShares: 0n } })).toThrow();
});

it('does not treat an HTTP batch carrying simulation errors as a connectivity failure', async () => {
  const { createPublicClient, http, fallback } = await import('viem');
  const { preflight } = await import('features/actions/planGuard');
  const run = async (status: number, code?: number) => {
    const seen: string[] = [];
    const node = (id: string) =>
      http('http://localhost:12345/batch/' + id, {
        retryCount: 0,
        batch: true,
        fetchFn: async (_, init) => {
          seen.push(id);
          const batch = JSON.parse(String(init?.body));
          expect(Array.isArray(batch)).toBe(true);
          if (id === 'a' && !code) return new Response('service unavailable', { status });
          const call = { status: '0x1', gasUsed: '0x12345', returnData: '0x', logs: [] };
          return Response.json(
            batch.map((req: { id: number }) => ({
              jsonrpc: '2.0',
              id: req.id,
              ...(id === 'a'
                ? { error: { code, message: code === 3 ? 'execution reverted' : 'invalid parameters' } }
                : { result: [{ transactions: [], calls: [call, call] }] })
            })),
            { status: id === 'a' ? status : 200 }
          );
        }
      });
    const client = createPublicClient({ transport: fallback([node('a'), node('b')], { retryCount: 0 }) });
    const contact = {
      ...client,
      chain: { id: 5042 },
      estimateGas: async () => 50000n,
      estimateFeesPerGas: async () => ({ maxFeePerGas: 2n }),
      getBlockNumber: async () => {
        throw Error('reached position checks');
      }
    };
    const outcome = await preflight(contact as any, buildTxPlan(input), 0, zeroAddress).catch((e: Error) => e.message);
    return { seen, outcome };
  };
  for (const [status, code] of [
    [400, 3],
    [400, -32602],
    [503, 3],
    [503, -32602],
    [422, undefined]
  ] as const) {
    const r = await run(status, code);
    expect(r.seen).toEqual(['a']);
    expect(r.outcome).not.toBe('reached position checks');
  }
  for (const status of [408, 429, 502, 503, 504]) {
    expect(await run(status)).toEqual({ seen: ['a', 'b'], outcome: 'reached position checks' });
  }
});

it('keeps normal reads batched while submitting simulations separately to preserve the RPC error', async () => {
  const { rpcTransport } = await import('config/rpcChains');
  const { vi } = await import('vitest');
  const batches: boolean[] = [];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    batches.push(Array.isArray(body));
    if (Array.isArray(body)) return Response.json(body.map((r) => ({ id: r.id, jsonrpc: '2.0', result: '0x1' })));
    return Response.json({ id: body.id, jsonrpc: '2.0', error: { code: -32602, message: 'invalid parameters' } }, { status: 400 });
  });
  try {
    const transport = rpcTransport('http://localhost:12346')({ retryCount: 0 });
    await transport.request({ method: 'eth_blockNumber' });
    await expect(transport.request({ method: 'eth_simulateV1', params: [{ blockStateCalls: [] }, 'latest'] })).rejects.toMatchObject({
      code: -32602
    });
    expect(batches).toEqual([true, false]);
  } finally {
    vi.unstubAllGlobals();
  }
});

async function runConfiguredSimulation(
  status: number,
  payload: number | string | ((id: number) => unknown),
  healthy: boolean | 'revert' = true,
  mime = 'application/json',
  report?: (message: string) => void
) {
  const { vi } = await import('vitest');
  const { createPublicClient, fallback } = await import('viem');
  const { rpcTransport } = await import('config/rpcChains');
  const { preflight } = await import('features/actions/planGuard');
  const nodes: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const id = JSON.parse(String(init.body)).id;
    const first = String(url).endsWith('/first');
    nodes.push(first ? 'first' : 'second');
    if (first && typeof payload === 'function') return Response.json(payload(id), { status });
    if (first && typeof payload === 'string') return new Response(payload, { status, headers: { 'Content-Type': mime } });
    if (first || !healthy)
      return Response.json(
        {
          jsonrpc: '2.0',
          id,
          error: {
            code: first ? payload : -32601,
            message: first ? (payload === 429 ? 'Too Many Requests' : 'invalid simulation') : 'method not found'
          }
        },
        { status: first ? status : 200 }
      );
    const call = { status: '0x1', gasUsed: '0x12345', returnData: '0x', logs: [] };
    return Response.json({
      id,
      jsonrpc: '2.0',
      result: [{ transactions: [], calls: [call, healthy === 'revert' ? { ...call, status: '0x0' } : call] }]
    });
  });
  try {
    const client = createPublicClient({
      transport: fallback(
        ['first', 'second'].map((id) => rpcTransport('http://localhost:12346/' + id)),
        { retryCount: 0 }
      )
    });
    const contact = {
      ...client,
      chain: { id: 5042 },
      estimateGas: async () => 35000n,
      estimateFeesPerGas: async () => ({ maxFeePerGas: 2n }),
      getBlockNumber: async () => {
        throw Error('position check');
      }
    };
    const outcome = await preflight(contact as any, buildTxPlan(input), 0, zeroAddress).catch((e: Error) => {
      report?.(describeError(e).title);
      return e.message;
    });
    return { nodes, advanced: outcome === 'position check' };
  } finally {
    vi.unstubAllGlobals();
  }
}

it('uses the configured transports to separate provider outages from a rejected simulation', async () => {
  for (const [status, body] of [
    [429, 429],
    [200, 429],
    [502, ''],
    [503, '  ']
  ] as const) {
    expect.soft(await runConfiguredSimulation(status, body, true)).toEqual({ nodes: ['first', 'second'], advanced: true });
    expect.soft(await runConfiguredSimulation(status, body, false)).toEqual({ nodes: ['first', 'second'], advanced: false });
  }
  for (const [status, body] of [
    [429, 3],
    [502, -32602],
    [400, 3],
    [200, '{'],
    [502, '{"result":null}'],
    [502, '{"jsonrpc":"2.0","result":']
  ] as const)
    expect.soft(await runConfiguredSimulation(status, body)).toEqual({ nodes: ['first'], advanced: false });
});

it('never consults another node after a conflicting simulation envelope, regardless of HTTP status', async () => {
  const failed = { status: '0x0', gasUsed: '0x123', returnData: '0x', logs: [] };
  for (const status of [200, 400, 429, 502]) {
    for (const code of [429, -32601]) {
      const outcome = await runConfiguredSimulation(status, (id) => ({
        id,
        jsonrpc: '2.0',
        error: { code, message: 'Too Many Requests' },
        result: [{ transactions: [], calls: [failed, failed] }]
      }));
      expect.soft(outcome, 'HTTP ' + status + ', RPC ' + code).toEqual({ nodes: ['first'], advanced: false });
    }
  }
});

it('handles equivalent gateway text and JSON strings and requires every call at the next provider to succeed', async () => {
  for (const [status, text] of [
    [429, 'Too Many Requests'],
    [503, 'Service Unavailable']
  ] as const) {
    for (const [body, mime] of [
      [text, 'text/plain'],
      [JSON.stringify(text), 'application/json'],
      [JSON.stringify(text), 'text/plain']
    ]) {
      for (const replacement of [true, false, 'revert'] as const) {
        const outcome = await runConfiguredSimulation(status, body, replacement, mime);
        expect
          .soft(outcome, String(status) + ' ' + mime + ' ' + replacement)
          .toEqual({ nodes: ['first', 'second'], advanced: replacement === true });
      }
    }
  }
});

it('does not interpret a contract error or a damaged response as an outage', async () => {
  for (const raw of [
    'execution reverted: Too Many Requests',
    JSON.stringify('execution reverted'),
    '{"result":',
    JSON.stringify('{"error":{"code":3}}')
  ]) {
    expect.soft(await runConfiguredSimulation(429, raw, true, 'text/plain')).toEqual({ nodes: ['first'], advanced: false });
  }
  const conflict = await runConfiguredSimulation(200, (id) => ({
    jsonrpc: '2.0',
    id,
    result: null,
    error: { code: 429, message: 'Too Many Requests' }
  }));
  expect(conflict).toEqual({ nodes: ['first'], advanced: false });
});

it('checks the outcome at every level, including a failed call disguised as a success', async () => {
  const ok = { status: '0x1', gasUsed: '0x123', returnData: '0x', logs: [] };
  const error = { code: 3, message: 'execution reverted' };
  for (const calls of [[ok, { ...ok, error }], [ok, { ...ok, status: '0x0' }], [ok]]) {
    expect
      .soft(await runConfiguredSimulation(200, (id) => ({ jsonrpc: '2.0', id, result: [{ transactions: [], calls }] })))
      .toEqual({ nodes: ['first'], advanced: false });
  }
  const valid = { transactions: [], calls: [ok, ok] };
  expect(await runConfiguredSimulation(200, (id) => ({ jsonrpc: '2.0', id, result: [valid] }))).toEqual({
    nodes: ['first'],
    advanced: true
  });
  expect(await runConfiguredSimulation(200, (id) => ({ jsonrpc: '2.0', id: id + 1, result: [valid] }))).toEqual({
    nodes: ['first'],
    advanced: false
  });
  expect(
    await runConfiguredSimulation(200, (id) => ({ jsonrpc: '2.0', id, result: [valid, { ...valid, calls: [{ ...ok, status: '0x0' }] }] }))
  ).toEqual({ nodes: ['first'], advanced: false });
});

it('does not let an outage message override conflicting details in the same wrapper', async () => {
  for (const status of [200, 429, 503]) {
    for (const payload of [
      { error: 'Internal Server Error', message: 'execution reverted', data: '0x1234' },
      { error: 'Too Many Requests', data: '0x1234' },
      { message: 'Service Unavailable', result: [] },
      { code: 3, message: 'Too Many Requests' },
      { error: { code: 429, message: 'execution reverted', data: '0x1234' } },
      { error: { code: 429, message: 'Too Many Requests' }, message: 'execution reverted' },
      { error: 'Too Many Requests', message: 'Contract rejected the call' }
    ]) {
      expect.soft(await runConfiguredSimulation(status, () => payload)).toEqual({ nodes: ['first'], advanced: false });
    }
  }
});

it('allows a clear proxy outage and requires successful replacement simulation', async () => {
  const html =
    '<html>\r\n<head><title>502 Bad Gateway</title></head>\r\n<body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx/1.28.0</center></body></html>';
  for (const [status, body, mime] of [
    [502, html, 'text/html'],
    [503, 'no healthy upstream', 'text/plain'],
    [503, JSON.stringify('no healthy upstream'), 'application/json']
  ] as const) {
    for (const replacement of [true, false, 'revert'] as const)
      expect
        .soft(await runConfiguredSimulation(status, body, replacement, mime))
        .toEqual({ nodes: ['first', 'second'], advanced: replacement === true });
  }
  expect(await runConfiguredSimulation(200, html, true, 'text/html')).toEqual({ nodes: ['first'], advanced: false });
  expect(await runConfiguredSimulation(502, html.replace('nginx/1.28.0', 'execution reverted'), true, 'text/html')).toEqual({
    nodes: ['first'],
    advanced: false
  });
});
it('requires the gateway status and JSON error description to agree', async () => {
  for (const [status, message] of [
    [429, 'Too Many Requests'],
    [503, 'Service Unavailable']
  ] as const) {
    for (const payload of [
      { code: status, message },
      { code: String(status), message },
      { statusCode: status, error: message },
      { error: message },
      { message }
    ]) {
      expect.soft(await runConfiguredSimulation(status, () => payload)).toEqual({ nodes: ['first', 'second'], advanced: true });
    }
    expect.soft(await runConfiguredSimulation(status, () => ({ code: 502, message }))).toEqual({ nodes: ['first'], advanced: false });
  }
});
it('reports a failed simulated call as such, without a signature or provider retry', async () => {
  const ok = { status: '0x1', gasUsed: '0x123', returnData: '0x', logs: [] };
  const failed = { ...ok, status: '0x0', error: { code: 3, message: 'execution reverted', data: '0x1234' } };
  let message = '';
  const outcome = await runConfiguredSimulation(
    200,
    (id) => ({ id, jsonrpc: '2.0', result: [{ transactions: [], calls: [ok, failed] }] }),
    true,
    'application/json',
    (text) => (message = text)
  );
  expect(outcome).toEqual({ nodes: ['first'], advanced: false });
  expect(message).toMatch(/simulation failed.*no signature/i);
});

it('preserves an explicit rate limit with a retry hint without trusting contradictory RPC errors', async () => {
  const limited = await runConfiguredSimulation(429, (id) => ({
    id,
    jsonrpc: '2.0',
    error: { code: 429, message: 'Rate limited', data: { retryAfter: 2 } }
  }));
  expect.soft(limited).toEqual({ nodes: ['first', 'second'], advanced: true });
  for (const code of [429, -32601, -32004, 4200]) {
    for (const failure of [
      { code, message: 'execution reverted' },
      { code, message: code === 429 ? 'Too Many Requests' : 'method not found', data: '0x1234' },
      { code, message: code === 429 ? 'Too Many Requests' : 'method not found', result: { status: '0x0' } }
    ]) {
      const outcome = await runConfiguredSimulation(200, (id) => ({ id, jsonrpc: '2.0', error: failure }));
      expect.soft(outcome).toEqual({ nodes: ['first'], advanced: false });
    }
  }
});

it('refuses proxy pages with any additional execution detail, including text outside the heading', async () => {
  const page = (text: string) =>
    '<html><head><title>500 Internal Server Error</title></head><body><h1>500 Internal Server Error</h1>' + text + '</body></html>';
  for (const body of [
    '<p>insufficient funds for gas * price + value</p>',
    '<p>invalid params</p>',
    '<p>unknown failure</p>',
    '<pre>0x1234</pre>'
  ]) {
    expect.soft(await runConfiguredSimulation(500, page(body), true, 'text/html')).toEqual({ nodes: ['first'], advanced: false });
  }
  expect(await runConfiguredSimulation(500, page('<hr><center>nginx</center>'), true, 'text/html')).toEqual({
    nodes: ['first', 'second'],
    advanced: true
  });
});

it('allows a complete rate limit message followed by a retry instruction only', async () => {
  for (const msg of [
    'Too many requests. Please retry after 2 seconds.',
    'Rate limit exceeded, retry in 250 ms',
    'Too Many Requests. Retry-After: 2'
  ]) {
    for (const next of [true, false, 'revert'] as const) {
      const site = await runConfiguredSimulation(429, (id) => ({ id, jsonrpc: '2.0', error: { code: 429, message: msg } }), next);
      expect.soft(site).toEqual({ nodes: ['first', 'second'], advanced: next === true });
    }
  }
  const ambiguous = 'Too many requests. Please retry after 2 seconds. Insufficient funds.';
  expect(await runConfiguredSimulation(429, (id) => ({ id, jsonrpc: '2.0', error: { code: 429, message: ambiguous } }))).toEqual({
    nodes: ['first'],
    advanced: false
  });
});

it('allows numeric retry hints on gateway objects without allowing arbitrary execution data', async () => {
  for (const hint of [{ retryAfter: 2 }, { retry_after: '2' }, { retryAfterMs: 1000 }, { 'Retry-After': '3' }]) {
    for (const metadata of [hint, { data: hint }]) {
      const r = await runConfiguredSimulation(429, () => ({ message: 'Too Many Requests', ...metadata }));
      expect.soft(r).toEqual({ nodes: ['first', 'second'], advanced: true });
    }
  }
  for (const hint of [{ retryAfter: -1 }, { retryAfter: '0x1234' }, { retryAfter: 2, result: {} }, { retryAfter: 'retry later' }]) {
    for (const metadata of [hint, { data: hint }])
      expect
        .soft(await runConfiguredSimulation(429, () => ({ message: 'Too Many Requests', ...metadata })))
        .toEqual({ nodes: ['first'], advanced: false });
  }
});

it('accepts only the requested method in the metadata of an unsupported-method reply', async () => {
  const run = (data: unknown) =>
    runConfiguredSimulation(200, (id) => ({ id, jsonrpc: '2.0', error: { code: -32601, message: 'Method not found', data } }));
  expect.soft(await run({ method: 'eth_simulateV1' })).toEqual({ nodes: ['first', 'second'], advanced: true });
  for (const data of [
    { method: 'eth_call' },
    { method: 'eth_simulateV1', data: '0x1234' },
    '0x1234',
    { method: 'eth_simulateV1', reason: 'insufficient funds' }
  ]) {
    expect.soft(await run(data)).toEqual({ nodes: ['first'], advanced: false });
  }
});

it('requires affirmative method-absence evidence before allowing provisional fees', async () => {
  const query = (message: string, metadata: boolean, healthy = false) =>
    runConfiguredSimulation(
      200,
      (id) => ({ jsonrpc: '2.0', id, error: { code: -32601, message, ...(metadata ? { data: { method: 'eth_simulateV1' } } : {}) } }),
      healthy
    );
  for (const metadata of [true, false]) {
    for (const message of [
      'out of gas',
      'Too Many Requests',
      'call failed',
      'method not found: execution reverted',
      'method eth_call is not supported',
      'method not found, insufficient funds',
      ''
    ]) {
      expect.soft(await query(message, metadata), message).toEqual({ nodes: ['first'], advanced: false });
    }
    for (const message of [
      'Method not found',
      'the method eth_simulateV1 does not exist/is not available',
      'method not supported: eth_simulateV1',
      'eth_simulateV1 is not supported',
      'Unsupported method',
      'Method eth_simulateV1 not found'
    ]) {
      expect.soft(await query(message, metadata), message).toEqual({ nodes: ['first', 'second'], advanced: true });
    }
  }
});
it('recognizes complete nginx and HAProxy pages and stops on unexplained content', async () => {
  const nginx =
    '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx/1.18.0 (Ubuntu)</center></body></html>';
  const haproxy = '<html><body><h1>503 Service Unavailable</h1>\nNo server is available to handle this request.\n</body></html>';
  for (const [status, page] of [
    [502, nginx],
    [503, haproxy]
  ] as const) {
    expect.soft(await runConfiguredSimulation(status, page, true, 'text/html')).toEqual({ nodes: ['first', 'second'], advanced: true });
    expect.soft(await runConfiguredSimulation(status, page, false, 'text/html')).toEqual({ nodes: ['first', 'second'], advanced: false });
    expect
      .soft(await runConfiguredSimulation(status, page.replace('</body>', 'insufficient funds</body>'), true, 'text/html'))
      .toEqual({ nodes: ['first'], advanced: false });
  }
});
it('never treats truncated or mismatched HTML as a completed proxy response', async () => {
  for (const page of [
    '<html><head><title>502 Bad Gateway',
    '<html><body><h1>502 Bad Gateway</h1>',
    '<html><head><title>502 Bad Gateway</h1></head></html>',
    '<html><body><p>502 Bad Gateway</p></body></html>',
    '<html><body><h1>502 Bad Gateway</h1></body></html><p>execution reverted</p>'
  ]) {
    expect.soft(await runConfiguredSimulation(502, page, true, 'text/html')).toEqual({ nodes: ['first'], advanced: false });
  }
});

// Default messages from @metamask/rpc-errors and viem, as well as the named Geth variant.
const methodAbsence = [
  [-32601, 'The method does not exist / is not available.'],
  [-32601, 'The method "eth_simulateV1" does not exist / is not available.'],
  [-32004, 'Method not supported.'],
  [4200, 'The requested method is not supported by this Ethereum provider.']
] as const;

it('recognizes complete method-absence messages while rejecting appended execution errors', async () => {
  for (const [code, message] of methodAbsence) {
    const result = (description: string) =>
      runConfiguredSimulation(200, (id) => ({ jsonrpc: '2.0', id, error: { code, message: description } }));
    expect.soft(await result(message), message).toEqual({ nodes: ['first', 'second'], advanced: true });
    expect.soft(await result(message + ' Out of gas.'), message).toEqual({ nodes: ['first'], advanced: false });
  }
});

it('requires a verified replacement after HTTP 429 even if the RPC error says the method is missing', async () => {
  for (const [code, message] of [...methodAbsence, [-32601, 'Method not found'] as const]) {
    const payload = (id: number) => ({ jsonrpc: '2.0', id, error: { code, message, data: { method: 'eth_simulateV1' } } });
    for (const next of [true, false, 'revert'] as const) {
      expect.soft(await runConfiguredSimulation(429, payload, next), message + ' / ' + next).toEqual({
        nodes: ['first', 'second'],
        advanced: next === true
      });
    }
  }
  for (const message of ['out of gas', 'Too Many Requests', 'Method eth_call not found']) {
    const payload = (id: number) => ({ jsonrpc: '2.0', id, error: { code: -32601, message } });
    expect.soft(await runConfiguredSimulation(429, payload)).toEqual({ nodes: ['first'], advanced: false });
  }
});
