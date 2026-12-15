import type { QueryClient } from '@tanstack/react-query';
import type { Address } from 'viem';
import type { Tracked } from 'utils/receipts';
import { userQueryKey } from 'hooks/useUserPositions';

export function requiresPosition(tx?: Tracked) {
  return tx?.status === 'confirmed' || tx?.status === 'replaced';
}

type Ticket = {
  tx: Tracked;
  spoke: Address;
  resolve: (success: boolean) => void;
};
type Queue = {
  pending: Ticket[];
  tasks: WeakMap<Tracked, Promise<boolean>>;
};
const clients = new WeakMap<QueryClient, Map<number, Queue>>();

async function readPositions(client: QueryClient, batch: Ticket[]) {
  const chainId = batch[0].tx.chainId;
  const owners = new Set(batch.map(({ tx }) => tx.owner.toLowerCase()));
  const markets = { queryKey: ['markets', chainId] };
  const balances = { queryKey: ['balance', { chainId }] };
  const users = {
    queryKey: ['user', chainId],
    predicate: ({ queryKey }: { queryKey: readonly unknown[] }) => owners.has(String(queryKey[3]).toLowerCase())
  };
  const cache = client.getQueryCache();
  const before = new Map(cache.findAll(balances).map((query) => [query, query.state.dataUpdateCount]));
  const targets = batch.map(({ tx, spoke }) => {
    const key = userQueryKey(chainId, spoke, tx.owner);
    return { key, previous: client.getQueryState(key)?.dataUpdateCount ?? 0 };
  });
  // Invalidation alone can join a first fetch with no data that began before
  // the transaction. Cancel those reads before starting any dependency again.
  await Promise.all([client.cancelQueries(users), client.cancelQueries(markets), client.cancelQueries(balances)]);
  await Promise.all([
    client.invalidateQueries({ ...users, refetchType: 'none' }),
    client.invalidateQueries(markets, { cancelRefetch: false }),
    client.invalidateQueries(balances, { cancelRefetch: false })
  ]);
  // One user's balance is cached on multiple spokes. Refresh active siblings
  // and the submitted positions. Inactive siblings remain invalidated.
  await client.refetchQueries(
    {
      queryKey: users.queryKey,
      predicate: (query) =>
        users.predicate(query) &&
        (query.isActive() || targets.some(({ key }) => key[2] === query.queryKey[2] && key[3] === query.queryKey[3]))
    },
    { cancelRefetch: false }
  );
  const advanced = ({ key, previous }: { key: readonly unknown[]; previous: number }) => {
    const result = client.getQueryState(key);
    return (
      !!result &&
      result.status === 'success' &&
      result.fetchStatus === 'idle' &&
      !result.isInvalidated &&
      result.data != null &&
      result.dataUpdateCount > previous
    );
  };
  // A form can mount and join this batch after the initial invalidation.
  // Check the active set at the continuation point, including those late readers.
  const activeBalances = () =>
    cache.findAll({ ...balances, type: 'active' }).map((query) => {
      const input = query.queryKey[1] as { address?: Address; token?: Address };
      return {
        key: query.queryKey,
        owner: input?.token ? undefined : input?.address?.toLowerCase(),
        previous: before.get(query) ?? 0,
        fetching: query.state.fetchStatus === 'fetching'
      };
    });
  let nativeReads = activeBalances();
  while (nativeReads.some((entry) => entry.fetching && entry.owner && owners.has(entry.owner))) {
    // A paused query can keep a pending promise until reconnect. Listen for
    // settlement, pause and observer removal instead of forcing a new fetch.
    await new Promise<void>((resolve) => {
      const unsubscribe = cache.subscribe(({ query }) => {
        if (query.queryKey[0] !== 'balance') return;
        unsubscribe();
        resolve();
      });
    });
    nativeReads = activeBalances();
  }
  return targets.map((target) => {
    const owner = target.key[3];
    return advanced(target) && nativeReads.every((entry) => entry.owner !== owner || advanced(entry));
  });
}

async function drain(client: QueryClient, queue: Queue, finished: () => void) {
  try {
    while (queue.pending.length) {
      const batch = queue.pending.splice(0);
      let results: boolean[];
      try {
        results = await readPositions(client, batch);
      } catch {
        results = batch.map(() => false);
      }
      batch.forEach(({ tx, resolve }, i) => {
        queue.tasks.delete(tx);
        resolve(results[i]);
      });
    }
  } finally {
    finished();
  }
}

// The invalidation set spans a chain. Only confirmations known before the
// current batch started can be satisfied by that batch.
export function refreshPosition(client: QueryClient, tx: Tracked, spoke: Address): Promise<boolean> {
  if (!requiresPosition(tx)) return Promise.resolve(true);
  const queues = clients.get(client) ?? new Map<number, Queue>();
  clients.set(client, queues);
  let queue = queues.get(tx.chainId);
  if (!queue) {
    const group: Queue = { pending: [], tasks: new WeakMap() };
    queues.set(tx.chainId, group);
    queueMicrotask(() => void drain(client, group, () => queues.delete(tx.chainId)));
    queue = group;
  }
  const task = queue.tasks.get(tx);
  if (task) return task;
  const pending = queue.pending;
  const result = new Promise<boolean>((resolve) => pending.push({ tx, spoke, resolve }));
  queue.tasks.set(tx, result);
  return result;
}
