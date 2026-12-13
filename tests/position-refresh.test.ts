import { expect, test } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { refreshPosition, requiresPosition } from '../src/features/actions/refreshPosition';
import type { Tracked } from '../src/utils/receipts';
import type { Address, Hash } from 'viem';

const owner: Address = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const spoke: Address = '0x1111111111111111111111111111111111111111';
const other: Address = '0x2222222222222222222222222222222222222222';
const key = ['user', 1, spoke, owner] as const;
function receipt(id: number, status: Tracked['status'] = 'confirmed'): Tracked {
  const hash = ('0x' + String(id).padStart(64, '0')) as Hash;
  return { chainId: 1, owner, label: 'Supply', operation: spoke + ':supply:' + id, summary: 'Supply', hash, originalHash: hash, status };
}
function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
}
function deferred() {
  let release!: (v: string) => void;
  const promise = new Promise<string>((resolve) => {
    release = resolve;
  });
  return { release, promise };
}

test('cancel even the first position fetch and require a new result after confirmation', async () => {
  const cache = client();
  const early = deferred();
  let reads = 0;
  const observer = new QueryObserver(cache, { queryKey: key, queryFn: () => (++reads === 1 ? early.promise : Promise.resolve('after')) });
  const stop = observer.subscribe(() => {});
  expect(reads).toBe(1);
  const gate = refreshPosition(cache, receipt(1), spoke);
  await new Promise((resolve) => setTimeout(resolve, 0));
  early.release('before');
  expect(await gate).toBe(true);
  expect(reads).toBe(2);
  expect(cache.getQueryData(key)).toBe('after');
  stop();
});

test('concurrent receipts use a single post-confirmation read, without cancelling one another', async () => {
  const cache = client();
  let reads = 0;
  await cache.fetchQuery({ queryKey: key, queryFn: async () => ++reads });
  const one = receipt(1);
  const results = await Promise.all([one, receipt(2), one].map((tx) => refreshPosition(cache, tx, spoke)));
  expect(results).toEqual([true, true, true]);
  expect(reads).toBe(2);
  expect(cache.getQueryData(key)).toBe(2);
});

test('a new confirmation that arrives during a read waits for a later one', async () => {
  const cache = client();
  const started = deferred(),
    finish = deferred();
  let reads = 0;
  await cache.fetchQuery({
    queryKey: key,
    queryFn: async () => {
      if (++reads === 2) {
        started.release('ready');
        return finish.promise;
      }
      return 'read-' + reads;
    }
  });
  const first = refreshPosition(cache, receipt(1), spoke);
  await started.promise;
  const second = refreshPosition(cache, receipt(2), spoke);
  finish.release('middle');
  expect(await Promise.all([first, second])).toEqual([true, true]);
  expect(cache.getQueryData(key)).toBe('read-3');
});

test('invalidate wallet positions and hub liquidity across spokes after replacement', async () => {
  const cache = client();
  const sibling = ['user', 1, other, owner];
  const markets = ['markets', 1, other];
  const elsewhere = ['user', 2, other, owner];
  const balances = ['balance', { chainId: 1, address: owner }];
  const tx = receipt(3, 'replaced');
  for (const k of [sibling, markets, elsewhere, balances]) cache.setQueryData(k, 'old');
  await cache.fetchQuery({ queryKey: key, queryFn: async () => 'fresh' });
  expect(requiresPosition(tx)).toBe(true);
  expect(await refreshPosition(cache, tx, spoke)).toBe(true);
  for (const k of [sibling, markets, balances]) expect(cache.getQueryState(k)?.isInvalidated).toBe(true);
  expect(cache.getQueryState(elsewhere)?.isInvalidated).toBe(false);
  expect(requiresPosition(receipt(4, 'unknown'))).toBe(false);
});

test('no acceptance of a disabled, absent or failed position, followed by explicit recovery', async () => {
  const cache = client();
  expect(await refreshPosition(cache, receipt(1), spoke)).toBe(false);
  let fail = false;
  await cache.fetchQuery({
    queryKey: key,
    queryFn: async () => {
      if (fail) throw Error('offline');
      return 'data';
    }
  });
  const tx = receipt(2);
  fail = true;
  expect(await refreshPosition(cache, tx, spoke)).toBe(false);
  fail = false;
  expect(await refreshPosition(cache, tx, spoke)).toBe(true);
  const obs = new QueryObserver(cache, { queryKey: key, enabled: false, queryFn: async () => 'unreachable' });
  const stop = obs.subscribe(() => {});
  expect(await refreshPosition(cache, receipt(3), spoke)).toBe(false);
  stop();
});

test('a stale active native balance prevents continuation until the owner obtains a new read', async () => {
  const cache = client();
  await cache.fetchQuery({ queryKey: key, queryFn: async () => 'fresh' });
  const balance = ['balance', { chainId: 1, address: owner.toUpperCase() }];
  let fail = false;
  const observer = new QueryObserver(cache, {
    queryKey: balance,
    queryFn: async () => {
      if (fail) throw Error('balance unavailable');
      return { value: 10n };
    }
  });
  const stop = observer.subscribe(() => {});
  await observer.refetch();
  fail = true;
  expect(await refreshPosition(cache, receipt(1), spoke)).toBe(false);
  expect(cache.getQueryState(balance)?.status).toBe('error');
  fail = false;
  expect(await refreshPosition(cache, receipt(1), spoke)).toBe(true);
  stop();
});

test.each([true, false])('await late native reads and propagate their outcome (success %s)', async (success) => {
  const cache = client();
  const afterStart = deferred();
  const finishPosition = deferred();
  const finishBalance = deferred();
  let reads = 0;
  await cache.fetchQuery({
    queryKey: key,
    queryFn: async () => {
      if (++reads === 1) return 'previous';
      afterStart.release('started');
      return finishPosition.promise;
    }
  });
  const balance = ['balance', { chainId: 1, address: owner }];
  cache.setQueryData(balance, { value: 1n });
  const tx = receipt(2);
  const first = refreshPosition(cache, tx, spoke);
  await afterStart.promise;
  const observer = new QueryObserver(cache, {
    queryKey: balance,
    queryFn: async () => {
      await finishBalance.promise;
      if (!success) throw Error('failed late refresh');
      return { value: 2n };
    }
  });
  const stop = observer.subscribe(() => {});
  const second = refreshPosition(cache, tx, spoke);
  finishPosition.release('fresh');
  let ended = false;
  const outcome = Promise.all([first, second]).then((values) => {
    ended = true;
    return values;
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const premature = ended;
  finishBalance.release('completed');
  const result = await outcome;
  stop();
  expect(premature).toBe(false);
  expect(result).toEqual([success, success]);
});

test('a remount joining during the position read cannot use a failed native balance', async () => {
  const cache = client();
  const started = deferred();
  const finish = deferred();
  let reads = 0;
  await cache.fetchQuery({
    queryKey: key,
    queryFn: async () => {
      if (++reads === 2) {
        started.release('position');
        return finish.promise;
      }
      return 'previous';
    }
  });
  const balance = ['balance', { chainId: 1, address: owner }];
  cache.setQueryData(balance, { value: 8n });
  const tx = receipt(1);
  const gate = refreshPosition(cache, tx, spoke);
  await started.promise;
  let offline = true;
  const observer = new QueryObserver(cache, {
    queryKey: balance,
    queryFn: async () => {
      if (offline) throw Error('unavailable');
      return { value: 7n };
    }
  });
  const stop = observer.subscribe(() => {});
  const joined = refreshPosition(cache, tx, spoke);
  await observer.refetch();
  expect(cache.getQueryState(balance)?.status).toBe('error');
  finish.release('after');
  expect(await Promise.all([gate, joined])).toEqual([false, false]);
  offline = false;
  expect(await refreshPosition(cache, tx, spoke)).toBe(true);
  stop();
});
