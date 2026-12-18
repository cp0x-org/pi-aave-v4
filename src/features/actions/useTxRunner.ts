import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAccount, usePublicClient, useWalletClient } from 'wagmi';
import { preflight } from './planGuard';
import type { Address, Hash, PublicClient } from 'viem';
import { describeError, type TxPlan, type TxStep } from 'protocol/writes';
import { dispatchError, dispatchInfo, dispatchSuccess } from 'utils/snackbar';
import { receipts, unresolved, type Tracked } from 'utils/receipts';
import { useReceipt } from 'hooks/useReceipt';
import { refreshPosition, requiresPosition } from './refreshPosition';

export type StepStatus =
  | 'pending'
  | 'simulating'
  | 'signing'
  | 'mining'
  | 'done'
  | 'failed'
  | 'unknown'
  | 'cancelled'
  | 'replaced'
  | 'skipped';
export type RunOutcome = 'done' | 'pending' | 'failed' | 'interrupted';

export interface StepState {
  step: Pick<TxStep, 'label' | 'description'>;
  status: StepStatus;
  kind?: string;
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
    kind: tx.stepKind,
    status: status[tx.status],
    hash: tx.hash,
    originalHash: tx.originalHash,
    volatile: tx.volatile,
    error: tx.status === 'reverted' ? 'Transaction reverted on-chain' : undefined
  };
}

function restored(tx: Tracked): RunnerState {
  const steps = receipts.plan(tx).map(receiptStep);
  if (tx.status === 'confirmed') {
    for (const label of tx.remainingLabels ?? []) {
      steps.push({ step: { label }, status: 'skipped' });
    }
  }
  return {
    summary: tx.summary,
    steps,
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
  const { transaction, key, pending, signing, check: checkReceipt, wait } = useReceipt(scope);
  // A → B → A is a new draft even when all displayed fields match again.
  const context = useMemo(() => ({ key, draft, walletChainId }), [key, draft, walletChainId]);
  const active = useRef<typeof context | null>(null);
  const inFlight = useRef<typeof context | null>(null);
  const [local, setLocal] = useState<{ context: typeof context; prior?: Tracked; value: RunnerState }>();
  const [dismissed, setDismissed] = useState<Tracked>();
  const [refreshed, setRefreshed] = useState<{ tx: Tracked; ok: boolean }>();
  const [refreshing, setRefreshing] = useState<Tracked>();
  useLayoutEffect(() => {
    active.current = context;
    return () => {
      active.current = null;
    };
  }, [context]);

  const refresh = useCallback(
    async (tx: Tracked) => {
      if (!spoke || !requiresPosition(tx)) return true;
      const selected = () => active.current?.key === key && receipts.latest(key) === tx;
      if (selected()) setRefreshing(tx);
      const ok = await refreshPosition(queryClient, tx, spoke);
      if (selected()) setRefreshed({ tx, ok });
      setRefreshing((current) => (current === tx ? undefined : current));
      return ok;
    },
    [queryClient, spoke, key]
  );

  const needsRefresh = requiresPosition(transaction) && refreshed?.tx !== transaction;
  const refreshFailed = !!transaction && refreshed?.tx === transaction && !refreshed.ok;
  useEffect(() => {
    if (transaction && needsRefresh && refreshing !== transaction) void refresh(transaction);
  }, [transaction, refresh, needsRefresh, refreshing]);

  const check = async () => {
    if (!transaction) return;
    if (refreshFailed) {
      await refresh(transaction);
      return;
    }
    if (transaction.status === 'unknown') await refresh(await checkReceipt());
  };

  // On a restored page, a pending read can finish after the route unmounts.
  // Join the existing observation and refresh the original cache regardless.
  useEffect(() => {
    if (transaction?.status === 'waiting') void checkReceipt().then(refresh);
  }, [transaction, checkReceipt, refresh]);

  const run = async (plan: TxPlan): Promise<RunOutcome> => {
    if (!walletClient || !publicClient || !scope || !owner || walletClient.account?.address.toLowerCase() !== owner.toLowerCase()) {
      dispatchError('Connect the owning wallet to send transactions');
      return 'failed';
    }
    if (walletClient.chain?.id !== chainId || walletChainId !== chainId) {
      dispatchError('Wallet is on a different network');
      return 'failed';
    }
    if (
      active.current !== context ||
      inFlight.current?.key === key ||
      receipts.isSigning(key) ||
      unresolved(receipts.latest(key)) ||
      needsRefresh ||
      refreshFailed ||
      (transaction && refreshing === transaction)
    )
      return 'interrupted';
    const planId = crypto.randomUUID();
    inFlight.current = context;
    const steps: StepState[] = plan.steps.map((step) => ({ step, kind: step.kind, status: 'pending' }));
    const show = (running: boolean, failed = false) => {
      if (active.current === context)
        setLocal({
          context,
          prior: transaction,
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
          steps[i] = { step, kind: step.kind, status: 'simulating' };
          show(true);
          const { gas, fees } = await preflight(publicClient as PublicClient, plan, i, owner, steps[i - 1]?.hash);
          if (active.current !== context) return 'interrupted';
          steps[i] = { step, kind: step.kind, status: 'signing' };
          show(true);
          const tx = await receipts.submit(
            {
              ...scope,
              label: step.label,
              summary: plan.summary,
              planId,
              index: i,
              stepKind: step.kind,
              remainingLabels: plan.steps.slice(i + 1).map((next) => next.label),
              draft,
              claim: step.kind === 'collateral' ? spoke!.toLowerCase() + ':collateral:' + operation.split(':').at(-1) : undefined
            },
            () =>
              walletClient.sendTransaction({
                account: owner,
                to: request.to,
                data: request.data,
                value: request.value,
                gas,
                ...fees,
                chain: walletClient.chain
              }),
            (options, binding) => {
              steps[i] = { step, kind: step.kind, status: 'mining', hash: options.hash, volatile: receipts.latest(key)?.volatile };
              show(true);
              return wait(options, binding);
            }
          );
          steps[i] = receiptStep(tx);
          if (unresolved(tx)) {
            if (active.current === context) setLocal(undefined);
            return 'pending';
          }
          if (!(await refresh(tx))) {
            if (active.current === context) setLocal(undefined);
            return 'interrupted';
          }
          if (active.current !== context) return 'interrupted';
          if (tx.status !== 'confirmed') {
            show(false, tx.status === 'reverted');
            return 'failed';
          }
          show(true);
        } catch (error) {
          if (active.current !== context) return 'interrupted';
          const friendly = describeError(error);
          steps[i] = { step, kind: step.kind, status: 'failed', error: friendly.title };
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
      if (inFlight.current === context) inFlight.current = null;
    }
  };

  const reset = () => {
    if (!pending && !inFlight.current) {
      setDismissed(transaction);
      setLocal(undefined);
    }
  };
  const submittedThenFailed =
    !!transaction &&
    local?.context.key === key &&
    local.value.failed &&
    local.value.steps.some((step) => step.hash === transaction.hash && step.status === 'done');
  const current = local?.context === context || submittedThenFailed ? local?.value : undefined;
  const receiptState = transaction ? restored(transaction) : idle;
  const observed = dismissed === transaction ? idle : receiptState;
  const state =
    transaction && (pending || refreshFailed || (current?.failed && !current.steps.some((s) => s.hash) && local?.prior !== transaction))
      ? observed
      : (current ?? observed);
  const applied = transaction && receipts.plan(transaction).find((row) => row.stepKind === 'action' && row.status === 'confirmed');
  const busy = !!(state.running || signing || needsRefresh || (transaction && refreshing === transaction));
  return { state, receiptState, run, reset, check, pending, busy, refreshFailed, applied, transaction, draft };
}
