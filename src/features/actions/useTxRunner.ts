import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAccount, usePublicClient, useWalletClient } from 'wagmi';
import type { Address, Hash } from 'viem';
import { describeError, type TxPlan, type TxStep } from 'protocol/writes';
import { dispatchError, dispatchInfo, dispatchSuccess } from 'utils/snackbar';
import { receipts, unresolved, type Tracked } from 'utils/receipts';
import { useReceipt } from 'hooks/useReceipt';

export type StepStatus = 'pending' | 'simulating' | 'signing' | 'mining' | 'done' | 'failed' | 'unknown' | 'cancelled' | 'replaced';
export type RunOutcome = 'done' | 'pending' | 'failed' | 'interrupted';

export interface StepState {
  step: Pick<TxStep, 'label' | 'description'>;
  status: StepStatus;
  hash?: Hash;
  originalHash?: Hash;
  volatile?: boolean;
  error?: string;
}

export interface RunnerState {
  summary?: string;
  steps: StepState[];
  running: boolean;
  finished: boolean;
  failed: boolean;
}

const idle: RunnerState = { steps: [], running: false, finished: false, failed: false };

function receiptStep(tx: Tracked): StepState {
  const status = {
    confirmed: 'done',
    reverted: 'failed',
    cancelled: 'cancelled',
    replaced: 'replaced',
    waiting: 'mining',
    unknown: 'unknown'
  } as const;
  return {
    step: { label: tx.label },
    status: status[tx.status],
    hash: tx.hash,
    originalHash: tx.originalHash,
    volatile: tx.volatile,
    error: tx.status === 'reverted' ? 'Transaction reverted on-chain' : undefined
  };
}

function restored(tx: Tracked): RunnerState {
  return {
    summary: tx.summary,
    steps: [receiptStep(tx)],
    running: tx.status === 'waiting',
    failed: tx.status === 'reverted',
    finished: !unresolved(tx)
  };
}

/** Only an uninterrupted, explicitly initiated run may request the next signature. */
export function useTxRunner(chainId: number, user: Address | undefined, spoke: Address | undefined, operation: string, draft = '') {
  const { data: walletClient } = useWalletClient({ chainId });
  const publicClient = usePublicClient({ chainId });
  const { address, chainId: walletChainId } = useAccount();
  const queryClient = useQueryClient();
  const owner = user && address?.toLowerCase() === user.toLowerCase() ? user : undefined;
  const scope = owner && spoke ? { owner, chainId, operation: spoke.toLowerCase() + ':' + operation } : undefined;
  const { transaction, key, pending, check: checkReceipt, wait } = useReceipt(scope);
  // A → B → A is a new draft even when all displayed fields match again.
  const context = useMemo(() => ({ key, draft, walletChainId }), [key, draft, walletChainId]);
  const active = useRef<typeof context | null>(null);
  const inFlight = useRef<typeof context | null>(null);
  const [local, setLocal] = useState<{ context: typeof context; value: RunnerState }>();
  const [dismissed, setDismissed] = useState<Tracked>();
  const [refreshing, setRefreshing] = useState('');
  useLayoutEffect(() => {
    active.current = context;
    return () => {
      active.current = null;
    };
  }, [context]);

  const invalidate = useCallback(async () => {
    await Promise.allSettled([
      queryClient.invalidateQueries({ queryKey: ['markets', chainId] }),
      queryClient.invalidateQueries({ queryKey: ['user', chainId] })
    ]);
  }, [queryClient, chainId]);

  const check = async () => {
    if (!pending || !transaction || transaction.status === 'waiting') return;
    setRefreshing(key);
    try {
      const result = await checkReceipt();
      if (!unresolved(result)) await invalidate();
    } finally {
      setRefreshing((current) => (current === key ? '' : current));
    }
  };

  const run = async (plan: TxPlan): Promise<RunOutcome> => {
    if (!walletClient || !publicClient || !scope || !owner || walletClient.account?.address.toLowerCase() !== owner.toLowerCase()) {
      dispatchError('Connect the owning wallet to send transactions');
      return 'failed';
    }
    if (walletClient.chain?.id !== chainId || walletChainId !== chainId) {
      dispatchError('Wallet is on a different network');
      return 'failed';
    }
    if (active.current !== context || inFlight.current || unresolved(receipts.latest(key)) || refreshing === key) return 'interrupted';
    inFlight.current = context;
    const steps: StepState[] = plan.steps.map((step) => ({ step, status: 'pending' }));
    const show = (running: boolean, failed = false) => {
      if (active.current === context)
        setLocal({
          context,
          value: {
            summary: plan.summary,
            steps: [...steps],
            running,
            failed,
            finished: !running
          }
        });
    };
    try {
      for (const [i, step] of plan.steps.entries()) {
        if (active.current !== context) return 'interrupted';
        const { request } = step;
        try {
          steps[i] = { step, status: 'simulating' };
          show(true);
          const estimated = await publicClient.estimateGas({ account: owner, to: request.to, data: request.data, value: request.value });
          if (active.current !== context) return 'interrupted';
          steps[i] = { step, status: 'signing' };
          show(true);
          const tx = await receipts.submit(
            { ...scope, label: step.label, summary: plan.summary },
            () =>
              walletClient.sendTransaction({
                account: owner,
                to: request.to,
                data: request.data,
                value: request.value,
                gas: (estimated * 130n) / 100n,
                chain: walletClient.chain
              }),
            (options) => {
              steps[i] = { step, status: 'mining', hash: options.hash };
              show(true);
              return wait(options);
            }
          );
          steps[i] = receiptStep(tx);
          if (unresolved(tx)) {
            if (active.current === context) setLocal(undefined);
            return 'pending';
          }
          await invalidate();
          if (active.current !== context) return 'interrupted';
          if (tx.status !== 'confirmed') {
            show(false, tx.status === 'reverted');
            return 'failed';
          }
          show(true);
        } catch (error) {
          if (active.current !== context) return 'interrupted';
          const friendly = describeError(error);
          steps[i] = { step, status: 'failed', error: friendly.title };
          show(false, true);
          if (friendly.rejected) dispatchInfo(friendly.title);
          else dispatchError(step.label + ' failed: ' + friendly.title);
          return 'failed';
        }
      }
      show(false);
      dispatchSuccess(plan.summary + ': done');
      return 'done';
    } finally {
      inFlight.current = null;
    }
  };

  const reset = () => {
    if (!pending && !inFlight.current) {
      setDismissed(transaction);
      setLocal(undefined);
    }
  };
  const current = local?.context === context ? local.value : undefined;
  const state = current ?? (transaction && dismissed !== transaction ? restored(transaction) : idle);
  return { state, run, reset, check, pending, busy: state.running || (refreshing !== '' && refreshing === key) };
}
