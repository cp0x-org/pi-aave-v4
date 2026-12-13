import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { usePublicClient } from 'wagmi';
import { operationKey, receipts, unresolved, type Scope, type Wait } from 'utils/receipts';

export function useReceipt(scope: Scope | undefined) {
  const key = scope ? operationKey(scope) : '';
  const chainId = scope?.chainId;
  const client = usePublicClient({ chainId });
  const snapshot = useCallback(() => (key ? receipts.latest(key) : undefined), [key]);
  const transaction = useSyncExternalStore(receipts.subscribe, snapshot, () => undefined);
  const wait = useCallback<Wait>(
    async (options) => {
      if (!client || client.chain.id !== chainId) throw new Error('Original network is unavailable');
      return client.waitForTransactionReceipt(options);
    },
    [client, chainId]
  );
  const check = useCallback(() => receipts.check(key, wait), [key, wait]);

  // A full reload loses the promise, not the transaction. Remounts in
  // this tab join the existing observation. A timeout requires a read retry.
  useEffect(() => {
    if (transaction?.status === 'waiting') void check();
  }, [transaction, check]);

  const explorer = client?.chain.id === chainId ? client?.chain.blockExplorers?.default.url : undefined;
  return { key, transaction, wait, check, explorer, pending: unresolved(transaction) };
}
