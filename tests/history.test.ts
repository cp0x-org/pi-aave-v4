import { describe, it, expect, vi } from 'vitest';
import { getAddress, zeroAddress } from 'viem';
import { loadSection, validateSection, type Query } from '../src/api/history';
import { HistoryStore } from '../scripts/history/store';
import { rankHolders, combineHub, shareChanges } from '../scripts/history/accounting';

const hub = getAddress('0x' + '11'.repeat(20)),
  spoke = getAddress('0x' + '22'.repeat(20));
const user = getAddress('0x' + '33'.repeat(20)),
  liquidator = getAddress('0x' + '44'.repeat(20));
const typed: Query = { kind: 'holders', chainId: 1, spoke, reserve: '7' };
const now = Date.now(),
  at = new Date(now).toISOString();
const data = [{ address: user, amount: '5', amountUsd: 5, weight: 0.5 }];
const fallback = () => Promise.resolve({ version: 1, query: typed, asOf: at, blocks: { 1: 240 }, data });
describe('section fallback', () => {
  it('accepts a valid empty primary answer without contacting another source', async () => {
    const other = vi.fn(fallback);
    expect((await loadSection(typed, async () => [], other)).data).toEqual([]);
    expect(other).not.toHaveBeenCalled();
  });
  it('recovers independently from an API error or malformed balances', async () => {
    for (const primary of [
      async () => {
        throw Error('HTTP 429');
      },
      async () => [{ ...data[0], weight: NaN }],
      async () => [{ ...data[0], amount: '' }]
    ]) {
      const actual = await loadSection(typed, primary, fallback);
      expect(actual.data).toEqual(data);
      expect(actual.asOf).toEqual(at);
    }
  });
  it('never substitutes another reserve, a stale index or missing network for a valid result', async () => {
    for (const change of [
      { query: { ...typed, reserve: '8' } },
      { asOf: '2000-01-01T00:00:00Z' },
      { blocks: {} },
      { data: [{ ...data[0], weight: 1.2 }] }
    ])
      await expect(
        loadSection(
          typed,
          async () => {
            throw Error('offline');
          },
          async () => ({ ...(await fallback()), ...change })
        )
      ).rejects.toThrow();
  });
  it('rejects invalid samples, missing fields and activities from a different chain', () => {
    expect(validateSection({ ...typed, kind: 'apy', window: 'ALL' }, { supply: [{ date: at, rate: NaN }], borrow: [] })).toBe(false);
    expect(validateSection({ kind: 'hubHistory', chainId: 1, hub, window: 'ALL' }, [{ date: at }])).toBe(false);
    expect(
      validateSection(
        { kind: 'activity', chains: [1], user },
        {
          items: [
            {
              chainId: 8453,
              spoke,
              spokeName: 'Main',
              symbol: 'USDC',
              timestamp: at,
              txHash: '0x' + 'ab'.repeat(32),
              type: 'Supply',
              amount: '2'
            }
          ]
        }
      )
    ).toBe(false);
  });
});
it('reconciles deposited shares after liquidation including amounts credited to the liquidator', () => {
  const delta = shareChanges('LiquidationCall', {
    user,
    liquidator,
    collateralSharesLiquidated: 12n,
    collateralSharesToLiquidator: 10n,
    receiveShares: true
  });
  expect(delta).toEqual([
    [user, -12n],
    [liquidator, 10n]
  ]);
  const row = rankHolders(
    new Map([
      [user, 8n],
      [liquidator, 10n]
    ]),
    18n,
    36n,
    0,
    100000000n
  );
  expect(row[0].address).toBe(liquidator);
  expect(row[0].amount).toBe('20');
  expect(() => rankHolders(new Map([[user, 8n]]), 18n, 36n, 0, 100000000n)).toThrow();
});
it('does not double count an asset listed on two spokes of a hub', () => {
  const asset = { assetId: '5', depositsUsd: 20, borrowsUsd: 10, availableLiquidityUsd: 9 };
  expect(combineHub([asset, asset], 1).depositsUsd).toBe(20);
  expect(() => combineHub([asset], 2)).toThrow();
});
it('rejects gaps, ignores repeats, and invalidates events and derived snapshots on a fork', () => {
  const db = new HistoryStore(':memory:');
  try {
    const row = {
      chainId: 1,
      spoke,
      hub,
      reserve: '7',
      owner: user,
      block: 10,
      hash: '0x' + 'ab'.repeat(32),
      idx: 0,
      time: now,
      type: 'Supply',
      symbol: 'USDC',
      amount: '2',
      changes: [[user, 2n]] as [string, bigint][]
    };
    const range = { chainId: 1, first: 10, last: 11, hash: 'aa', time: now, events: [row] };
    db.append(range);
    db.append(range);
    expect(db.balances(1, spoke, '7').get(user)).toEqual(2n);
    expect(() => db.append({ ...range, first: 13, last: 14 })).toThrow();
    db.sample(1, 11, now, 'apy', spoke, '7', { supply: 1, borrow: 2 });
    db.rewind(1, 9);
    expect(db.balances(1, spoke, '7').size).toBe(0);
    expect(db.series(1, 'apy', spoke, '7', 0)).toHaveLength(0);
  } finally {
    db.close();
  }
});
it('computes utilization with liquid assets and borrowings, excluding swept balances', () => {
  expect(combineHub([{ assetId: '1', depositsUsd: 40, borrowsUsd: 10, availableLiquidityUsd: 10 }], 1).utilization).toEqual(0.5);
});
it('does not expose partial windows or incomplete multi-chain activity', () => {
  const db = new HistoryStore(':memory:');
  try {
    db.append({ chainId: 1, first: 1, last: 3, hash: 'abc', time: now, events: [] });
    db.sample(1, 3, now, 'apy', spoke, '7', { supply: 0.05, borrow: 0.08 });
    expect(() => db.answer({ kind: 'apy', chainId: 1, spoke, reserve: '7', window: 'LAST_MONTH' }, new Map(), now)).toThrow();
    expect(() => db.answer({ kind: 'activity', chains: [1, 8453], user }, new Map(), now)).toThrow();
  } finally {
    db.close();
  }
});
it('validates requests before querying history', async () => {
  const { parseRequest } = await import('../scripts/history/service');
  expect(parseRequest(typed)).toEqual(typed);
  for (const q of [
    { ...typed, chainId: 0 },
    { ...typed, kind: 'unknown' },
    { ...typed, reserve: '7foo' },
    { kind: 'activity', user, chains: [1, 1] },
    { kind: 'activity', user, chains: [1], cursor: '-1' }
  ])
    expect(() => parseRequest(q)).toThrow();
});

it('indexes activity for the owner rather than the gateway, and rejects out-of-catalog reserves', async () => {
  const { convertLog } = await import('../scripts/history/indexer');
  const entry = { chainId: 1, spoke, reserve: '7', hub, symbol: 'USDC', decimals: 6 };
  const log = {
    blockNumber: 123n,
    transactionHash: '0x' + '11'.repeat(32),
    logIndex: 1,
    address: spoke,
    eventName: 'Supply',
    args: { reserveId: 7n, caller: liquidator, user, suppliedShares: 7n, suppliedAmount: 2_000_000n }
  };
  const catalog = new Map([[spoke + ':7', entry]]);
  const row = convertLog(1, log, now, catalog);
  expect(row).toMatchObject({ owner: user, amount: '2', idx: 1, block: 123, changes: [[user, 7n]] });
  expect(() => convertLog(1, log, now, new Map())).toThrow();
});
it('includes read-only deployments without adding transaction targets', async () => {
  const { historyDeployment } = await import('../scripts/history/catalog');
  const { getDeployment } = await import('../src/config/deployments');
  const eth = historyDeployment(1);
  const sentora = eth.spokes.find((s) => s.name === 'RLUSD Yield')!;
  expect(sentora.address.slice(-4)).toBe('4e52');
  expect(getDeployment(1)!.spokes.some((s) => s.address === sentora.address)).toBe(false);
  expect(historyDeployment(43114).spokes.some((x) => x.address.endsWith('650A'))).toBe(true);
});
it('does not coerce empty API rates to zero and never sends a watched address off origin', async () => {
  const { backupReader } = await import('api/history');
  vi.resetModules();
  vi.stubGlobal('window', { location: { origin: 'https://example.test' } });
  vi.stubEnv('VITE_AAVE_API_URL', 'https://example.test/graphql');
  const fetcher = vi.fn(async () => Response.json({ data: { supply: [{ date: at, avgRate: { value: '' } }], borrow: [] } }));
  vi.stubGlobal('fetch', fetcher);
  try {
    const { fetchApyHistory } = await import('api/queries');
    await expect(fetchApyHistory('reserve', 'LAST_DAY')).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledOnce();
    const before = fetcher.mock.calls.length;
    await expect(
      backupReader('https://other.test/endpoint', { kind: 'activity', user, chains: [1] }, new AbortController().signal)!()
    ).rejects.toThrow();
    expect(fetcher.mock.calls.length).toBe(before);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it('withholds unverified activity through partial import and after a rollback', () => {
  const db = new HistoryStore(':memory:');
  try {
    const q: Query = { kind: 'activity', user, chains: [1] };
    db.append({ chainId: 1, first: 1, last: 8, time: now, hash: 'a', events: [] });
    expect(() => db.answer(q, new Map(), now)).toThrow();
    db.markVerified(1, 8, 'a');
    expect(db.answer(q, new Map(), now).data).toMatchObject({ items: [] });
    db.rewind(1, 0);
    expect(() => db.answer(q, new Map(), now)).toThrow();
  } finally {
    db.close();
  }
});
it('does not serve old holder samples from a later incomplete batch', () => {
  const db = new HistoryStore(':memory:');
  try {
    db.append({ chainId: 1, first: 1, last: 8, time: now, hash: 'a', events: [] });
    db.sample(1, 7, now - 10000, 'holders', spoke, '7', data);
    db.markVerified(1, 8, 'a');
    expect(() => db.answer(typed, new Map(), now)).toThrow();
  } finally {
    db.close();
  }
});

it('has usable multicall contracts for every configured history network, including Arc', async () => {
  const { historyChains } = await import('../src/config/rpcChains');
  expect(historyChains.map((c) => c.id).sort((a, b) => a - b)).toEqual([1, 5042, 8453, 43114]);
  for (const c of historyChains) expect(c.contracts?.multicall3?.address).toMatch(/^0x[0-9a-f]{40}$/i);
});

it('serves the five sections from a reconciled local store and switches back on primary recovery', async () => {
  const { historyDeployment } = await import('../scripts/history/catalog');
  const { historyServer } = await import('../scripts/history/service');
  const main = historyDeployment(1).spokes[0].address.toLowerCase();
  const db = new HistoryStore(':memory:');
  const server = historyServer(db);
  const t = Math.floor(now / 3600000) * 3600000;
  db.startTime(1, t - 3600000);
  db.append({
    chainId: 1,
    first: 1,
    last: 2,
    hash: 'tip',
    time: now,
    events: [
      {
        chainId: 1,
        spoke: main,
        hub,
        reserve: '7',
        owner: user,
        block: 2,
        hash: '0x' + '12'.repeat(32),
        idx: 0,
        time: t,
        type: 'Supply',
        symbol: 'USDC',
        amount: '5',
        changes: [[user, 5n]]
      }
    ]
  });
  for (const ts of [t - 3600000, t])
    db.batch(1, ts === t ? 2 : 1, ts, [
      { kind: 'apy', address: main, reserve: '7', data: { supply: 0.02, borrow: 0.03 } },
      { kind: 'hubHistory', address: hub, reserve: '', data: { depositsUsd: 5, borrowsUsd: 0, availableLiquidityUsd: 5, utilization: 0 } }
    ]);
  db.batch(1, 2, now, [{ kind: 'holders', address: main, reserve: '7', data }], false);
  db.markVerified(1, 2, 'tip');
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw Error('No test endpoint');
    const queries: Query[] = [
      { kind: 'holders', chainId: 1, spoke: main, reserve: '7' },
      { kind: 'hubHistory', chainId: 1, hub, window: 'LAST_DAY' },
      { kind: 'apy', chainId: 1, spoke: main, reserve: '7', window: 'ALL' },
      { kind: 'hubActivity', chainId: 1, hub },
      { kind: 'activity', chains: [1], user }
    ];
    for (const q of queries) {
      const backup = vi.fn(async () => {
        const response = await fetch('http://127.0.0.1:' + addr.port + '/aave-history/v1', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(q)
        });
        expect(response.status).toBe(200);
        return response.json();
      });
      const result = await loadSection<unknown>(
        q,
        async () => {
          throw Error('Offline');
        },
        backup
      );
      expect(result.blocks).toEqual({ '1': 2 });
      expect((await loadSection(q, async () => result.data, backup)).asOf).toBeUndefined();
      expect(backup).toHaveBeenCalledOnce();
    }
  } finally {
    server.close();
    db.close();
  }
});

it('keeps verification and event selection in one snapshot while another connection appends', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(tmpdir() + '/v4-snapshot-');
  const writer = new HistoryStore(dir + '/local.sqlite');
  const reader = new HistoryStore(dir + '/local.sqlite', true);
  try {
    writer.append({ chainId: 1, first: 1, last: 8, time: now, hash: 'a', events: [] });
    writer.markVerified(1, 8, 'a');
    const old = reader.tip.bind(reader);
    vi.spyOn(reader, 'tip').mockImplementationOnce((chain) => {
      const tip = old(chain);
      writer.append({
        chainId: 1,
        first: 9,
        last: 9,
        time: now,
        hash: 'b',
        events: [
          {
            chainId: 1,
            owner: user,
            spoke,
            hub,
            reserve: '7',
            symbol: 'USDC',
            hash: '0x' + '12'.repeat(32),
            idx: 0,
            block: 9,
            amount: '1',
            changes: [],
            type: 'Supply',
            time: now
          }
        ]
      });
      return tip;
    });
    const q = { kind: 'activity' as const, chains: [1], user };
    const names = new Map([['1:' + spoke, 'Main']]);
    expect(reader.answer(q, names, now).data).toEqual({ items: [] });
    expect(() => reader.answer(q, names, now)).toThrow();
  } finally {
    reader.close();
    writer.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
it('checks leading and trailing samples per active series but allows pre-listing hours', () => {
  const h = 3600000,
    t = Math.floor(now / h) * h;
  const q = { kind: 'hubHistory' as const, chainId: 1, hub, window: 'LAST_DAY' as const };
  const row = {
    kind: 'hubHistory',
    address: hub,
    reserve: '',
    data: { depositsUsd: 1, borrowsUsd: 0, availableLiquidityUsd: 1, utilization: 0 }
  };
  for (const [listed, missing, pass] of [
    [0, 0, false],
    [1, 0, true],
    [0, 3, false],
    [0, -1, true]
  ] as const) {
    const db = new HistoryStore(':memory:');
    try {
      db.startTime(1, t - 3 * h);
      db.append({
        chainId: 1,
        first: 1,
        last: 4,
        time: now,
        hash: 'a',
        events: [
          {
            chainId: 1,
            owner: '',
            spoke,
            hub,
            reserve: '7',
            symbol: 'USDC',
            hash: '0x' + '12'.repeat(32),
            idx: 0,
            block: 1 + listed,
            amount: '',
            changes: [],
            type: 'AddReserve',
            time: t - (3 - listed) * h
          }
        ]
      });
      db.markVerified(1, 4, 'a');
      for (let i = 0; i < 4; i++) db.batch(1, i + 1, t - (3 - i) * h, i === missing ? [] : [row]);
      const run = () => db.answer(q, new Map(), now);
      if (pass) expect(run).not.toThrow();
      else expect(run).toThrow();
    } finally {
      db.close();
    }
  }
});
it('returns non-zero for a catalog mismatch even if the manifest is readable', async () => {
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      `
 globalThis.fetch=async url=>Response.json(String(url).includes('/graphql')?{data:{chains:[],spokes:[],hubs:[]}}:{modules:[],packageVersion:'fixture'});
 await import('./scripts/check-deployments.ts')`
    ],
    { encoding: 'utf8' }
  );
  expect(result.stdout).toMatch(/History coverage mismatch/);
  expect(result.status).toBe(1);
});

it('prevents pre-listing databases from supplying a reader or resuming a writer', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(tmpdir() + '/v4-legacy-');
  const path = dir + '/v4.sqlite';
  try {
    const old = new DatabaseSync(path);
    old.exec(
      "CREATE TABLE ranges(chain INTEGER, first INTEGER, last INTEGER, hash TEXT, time INTEGER); INSERT INTO ranges VALUES(1, 1, 200, 'old', 10)"
    );
    old.close();
    for (const mode of [true, false]) expect(() => new HistoryStore(path, mode).close()).toThrow(/rebuild/i);
    const original = new DatabaseSync(path, { readOnly: true });
    expect(original.prepare('SELECT last FROM ranges').get()?.last).toBe(200);
    original.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it('uses a listing index bounded by reserve or hub for the earliest listing lookup', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(tmpdir() + '/v4-listing-');
  const path = dir + '/v4.sqlite';
  try {
    const writer = new HistoryStore(path);
    writer.close();
    const db = new DatabaseSync(path, { readOnly: true });
    for (const [predicate, expected] of [
      ["spoke='a' AND reserve='1'", /chain=\? AND spoke=\? AND reserve=\?/],
      ["hub='a'", /chain=\? AND hub=\?/]
    ] as const) {
      const plan = db
        .prepare('EXPLAIN QUERY PLAN SELECT min(time) FROM events WHERE chain=1 AND ' + predicate + " AND type='AddReserve'")
        .all();
      expect(plan.map((r) => r.detail).join(' ')).toMatch(expected);
    }
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
