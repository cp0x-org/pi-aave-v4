import { afterEach, expect, it, vi } from 'vitest';
import { encodeEventTopics, toHex, type PublicClient } from 'viem';
import { spokeAbi } from '../src/abi';
import { historyDeployment } from '../scripts/history/catalog';
import { sync } from '../scripts/history/indexer';
import { HistoryStore } from '../scripts/history/store';

vi.mock('../src/protocol/reads', () => ({
  fetchSpokeMarkets: async (_rpc: unknown, { chainId, spoke }: { chainId: number; spoke: string }) => [
    { chainId, spoke, reserve: { hub: historyDeployment(chainId).hubs[0].address, assetId: 0n, reserveId: 0n, decimals: 18 } }
  ]
}));

const hash = (n: bigint) => toHex(n, { size: 32 });
const stores: HistoryStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});

function fixture(id = 8453) {
  const first = id === 43114 ? 89721383n : 51478830n;
  const dep = historyDeployment(id);
  const db = new HistoryStore(':memory:');
  stores.push(db);
  const getBlock =
    (head: bigint) =>
    async ({ blockNumber = head }: { blockNumber?: bigint }) => ({ number: blockNumber, timestamp: blockNumber, hash: hash(blockNumber) });
  const state = {
    getChainId: async () => id,
    getBlock: getBlock(first + 9n),
    getCode: vi.fn(async ({ blockNumber }: { blockNumber: bigint }) => {
      if (id === 43114 && blockNumber < first - 1n) throw Error('Historical request timed out');
      return blockNumber >= first ? '0x01' : undefined;
    }),
    readContract: async ({ functionName }: { functionName: string }) => (functionName === 'ORACLE' ? dep.spokes[0].address : 0n),
    multicall: async ({ contracts }: { contracts: unknown[] }) => contracts.map(() => true),
    getLogs: vi.fn(async () => {
      throw Error('Archive does not serve logs');
    })
  };
  const events = {
    getChainId: async () => id,
    getBlock: getBlock(first + 4n),
    getLogs: vi.fn(async (_filter: { fromBlock: bigint; toBlock: bigint }): Promise<unknown[]> => [])
  };
  const run = (split = true) =>
    sync(
      state as unknown as PublicClient,
      db,
      id,
      3,
      new AbortController().signal,
      0,
      split ? (events as unknown as PublicClient) : undefined
    );
  return { db, first, state, events, run, id, dep };
}

it.each([8453, 43114])('starts at the checked deployment on %i and stops at the common finalized height', async (id) => {
  const { first, state, events, run, db, dep } = fixture(id);
  await run();
  expect(state.getLogs).not.toHaveBeenCalled();
  expect(state.getCode.mock.calls.filter(([p]) => p.blockNumber === first - 1n)).toHaveLength(dep.spokes.length);
  expect(events.getLogs.mock.calls.map(([p]) => [p.fromBlock, p.toBlock])).toEqual([
    [first, first + 2n],
    [first + 3n, first + 4n]
  ]);
  expect(db.tip(id)?.last).toBe(Number(first + 4n));
});

it('resumes from the next block after a log read fails', async () => {
  const { first, events, run, db, id } = fixture();
  events.getLogs.mockResolvedValueOnce([]).mockRejectedValueOnce(Error('Read failure'));
  await expect(run()).rejects.toThrow('Read failure');
  expect(db.tip(id)?.last).toBe(Number(first + 2n));
  await run();
  expect(events.getLogs).toHaveBeenLastCalledWith(expect.objectContaining({ fromBlock: first + 3n, toBlock: first + 4n }));
  expect(db.tip(id)?.last).toBe(Number(first + 4n));
});

it('keeps the single provider path when no log endpoint is configured', async () => {
  const { first, state, events, run, db, id } = fixture();
  Object.assign(state, { getLogs: events.getLogs });
  await run(false);
  expect(db.tip(id)?.last).toBe(Number(first + 9n));
});

it('uses the archive height when the log provider is ahead', async () => {
  const { first, events, state, run, db, id } = fixture();
  [state.getBlock, events.getBlock] = [events.getBlock, state.getBlock];
  await run();
  expect(db.tip(id)?.last).toBe(Number(first + 4n));
});

it('leaves the range uncommitted if its hash changes while reading logs', async () => {
  const { events, run, db, id } = fixture();
  events.getLogs.mockImplementationOnce(async () => {
    const read = events.getBlock;
    events.getBlock = async (p) => ({ ...(await read(p)), hash: hash(0n) });
    return [];
  });
  await expect(run()).rejects.toThrow('Range changed while reading');
  expect(db.tip(id)).toBeUndefined();
});

it('rejects a log provider on a different network before reading any ranges', async () => {
  const { events, run, db, id } = fixture();
  events.getChainId = async () => 1;
  await expect(run()).rejects.toThrow(/network/i);
  expect(events.getLogs).not.toHaveBeenCalled();
  expect(db.tip(id)).toBeUndefined();
});

it.each([0n, 2n])('rejects a mismatched boundary %s even for an empty event response', async (delta) => {
  const { events, first, run, db, id } = fixture();
  const read = events.getBlock;
  events.getBlock = async (p) => {
    const block = await read(p);
    return block.number === first + delta ? { ...block, hash: hash(0n) } : block;
  };
  await expect(run()).rejects.toThrow(/block|range/i);
  expect(db.tip(id)).toBeUndefined();
});

it.each(['earlier', 'absent'])('refuses a stale first block when code is %s', async (mode) => {
  const { state, run, first, db, id } = fixture(43114);
  state.getCode.mockImplementation(async ({ blockNumber }) =>
    blockNumber >= (mode === 'earlier' ? first - 1n : first + 1n) ? '0x01' : undefined
  );
  await expect(run()).rejects.toThrow(/deployment/i);
  expect(db.tip(id)).toBeUndefined();
});

it('checks every event hash even when two listings share a block', async () => {
  const { first, events, run, dep, db, id } = fixture();
  const listing = {
    address: dep.spokes[0].address,
    blockNumber: first + 1n,
    transactionHash: hash(12n),
    data: '0x',
    removed: false,
    topics: encodeEventTopics({ abi: spokeAbi, eventName: 'AddReserve', args: { reserveId: 0n, assetId: 0n, hub: dep.hubs[0].address } })
  };
  events.getLogs.mockResolvedValueOnce([
    { ...listing, logIndex: 0, blockHash: hash(first + 1n) },
    { ...listing, logIndex: 1, blockHash: hash(0n) }
  ]);
  await expect(run()).rejects.toThrow(/reorganized/i);
  expect(db.tip(id)).toBeUndefined();
});

it.each([
  ['invalid network setting', { HISTORY_BLOCKS_43114: '0' }],
  ['overridden global setting', { HISTORY_BLOCKS: '0' }]
])('still contacts Base with an %s', async (_label, settings) => {
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(tmpdir() + '/history-config-');
  try {
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type=module',
        '-e',
        `
          process.argv[2] = 'sync';
          globalThis.fetch = async (url) => {
            console.log(new URL(url).hostname);
            return new Response('', { status: 503 });
          };
          await import('./scripts/history/cli.ts');`
      ],
      {
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          HISTORY_DB: dir + '/index.sqlite',
          HISTORY_RPC_43114: 'https://avalanche.test',
          HISTORY_RPC_8453: 'https://base.test',
          HISTORY_BLOCKS_8453: '2000',
          ...settings
        }
      }
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('base.test');
    expect(result.stdout).not.toContain('avalanche.test');
    expect(result.stderr).toContain('network 43114');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
