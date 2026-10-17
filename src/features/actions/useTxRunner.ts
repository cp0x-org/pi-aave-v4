import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { usePublicClient, useWalletClient } from 'wagmi';
import type { Address, Hash } from 'viem';
import { describeError, type TxPlan, type TxStep } from 'protocol/writes';
import { dispatchError, dispatchInfo, dispatchSuccess } from 'utils/snackbar';

export type StepStatus = 'pending' | 'simulating' | 'signing' | 'mining' | 'done' | 'failed';

export interface StepState {
  step: TxStep;
  status: StepStatus;
  hash?: Hash;
  error?: string;
}

export interface RunnerState {
  plan?: TxPlan;
  steps: StepState[];
  running: boolean;
  finished: boolean;
  failed: boolean;
}

const idle: RunnerState = { steps: [], running: false, finished: false, failed: false };

/** Executes a TxPlan step by step with the connected wallet: simulate → sign → wait for receipt. */
export function useTxRunner(chainId: number, user: Address | undefined, spoke: Address | undefined) {
  const { data: walletClient } = useWalletClient({ chainId });
  const publicClient = usePublicClient({ chainId });
  const queryClient = useQueryClient();
  const [state, setState] = useState<RunnerState>(idle);

  const invalidate = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['markets', chainId] });
    queryClient.invalidateQueries({ queryKey: ['user', chainId] });
  }, [queryClient, chainId]);

  const run = useCallback(
    async (plan: TxPlan): Promise<boolean> => {
      if (!walletClient || !publicClient || !user) {
        dispatchError('Connect a wallet to send transactions');
        return false;
      }
      if (walletClient.chain?.id !== chainId) {
        dispatchError('Wallet is on a different network');
        return false;
      }
      const steps: StepState[] = plan.steps.map((step) => ({ step, status: 'pending' }));
      setState({ plan, steps, running: true, finished: false, failed: false });
      const update = (i: number, patch: Partial<StepState>) =>
        setState((s) => ({ ...s, steps: s.steps.map((st, j) => (j === i ? { ...st, ...patch } : st)) }));

      for (let i = 0; i < plan.steps.length; i++) {
        const { request } = plan.steps[i];
        try {
          update(i, { status: 'simulating' });
          // dry-run (surfaces decoded contract errors before the wallet prompt) and gas estimate.
          // Hub interest accrual depends on block.timestamp, so a tx mined in a later block can need more
          // gas than the estimate taken on the pending state: add a 30% buffer.
          const estimated = await publicClient.estimateGas({ account: user, to: request.to, data: request.data, value: request.value });
          update(i, { status: 'signing' });
          const hash = await walletClient.sendTransaction({
            account: user,
            to: request.to,
            data: request.data,
            value: request.value,
            gas: (estimated * 130n) / 100n,
            chain: walletClient.chain
          });
          update(i, { status: 'mining', hash });
          dispatchInfo(`${plan.steps[i].label}: transaction sent`);
          const receipt = await publicClient.waitForTransactionReceipt({ hash });
          if (receipt.status !== 'success') throw new Error('Transaction reverted on-chain');
          update(i, { status: 'done' });
          invalidate();
        } catch (e) {
          const friendly = describeError(e);
          update(i, { status: 'failed', error: friendly.title });
          setState((s) => ({ ...s, running: false, finished: true, failed: true }));
          if (friendly.rejected) dispatchInfo(friendly.title);
          else dispatchError(`${plan.steps[i].label} failed: ${friendly.title}`);
          return false;
        }
      }
      setState((s) => ({ ...s, running: false, finished: true, failed: false }));
      dispatchSuccess(`${plan.summary}: done`);
      invalidate();
      return true;
    },
    [walletClient, publicClient, user, chainId, invalidate]
  );

  const reset = useCallback(() => setState(idle), []);
  void spoke;
  return { state, run, reset, canSend: !!walletClient && walletClient.chain?.id === chainId };
}
