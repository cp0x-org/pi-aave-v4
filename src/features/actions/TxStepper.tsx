import { Box, CircularProgress, Link, Step, StepContent, StepLabel, Stepper, Typography } from '@mui/material';
import { IconCircleCheck, IconCircleX } from '@tabler/icons-react';
import { explorerTxUrl } from 'config/chains';
import type { RunnerState, StepState } from './useTxRunner';

const STATUS_TEXT: Record<string, string> = {
  pending: 'Waiting',
  simulating: 'Checking…',
  signing: 'Confirm in your wallet',
  mining: 'Waiting for confirmation…',
  done: 'Confirmed',
  unknown: 'Confirmation unavailable. Check this transaction before proceeding.',
  replaced: 'Replaced by a different transaction',
  cancelled: 'Transaction cancelled',
  skipped: 'No submission recorded. Review your updated position before continuing.',
  failed: 'Failed'
};

export function partialSupply(steps: StepState[]) {
  const action = steps.findIndex((s) => s.kind === 'action' && s.status === 'done');
  if (action < 0) return false;
  const next = steps[action + 1];
  return !!next && (next.kind === 'collateral' || next.status === 'skipped') && ['failed', 'cancelled', 'skipped'].includes(next.status);
}

/** Vertical list of a transaction plan's steps with live status. */
export default function TxStepper({ state, chainId }: { state: RunnerState; chainId: number }) {
  if (state.steps.length === 0) return null;
  const active = state.steps.findIndex((s) => s.status !== 'done');
  return (
    <Box role="status" sx={{ mt: 1, overflowWrap: 'anywhere', minWidth: 0 }}>
      {partialSupply(state.steps) && (
        <Typography color="warning.main" variant="body2">
          Deposit confirmed. Check “Use as collateral” to complete the collateral step. Do not deposit again.
        </Typography>
      )}
      {state.summary && (
        <Typography data-receipt-summary variant="body2">
          {state.summary}
        </Typography>
      )}
      <Stepper orientation="vertical" activeStep={active === -1 ? state.steps.length : active} sx={{ mt: 1 }}>
        {state.steps.map((s, i) => (
          <Step key={i} expanded>
            <StepLabel
              error={s.status === 'failed'}
              icon={
                s.status === 'done' ? (
                  <IconCircleCheck size={22} color="var(--mui-palette-success-main, #23d92b)" style={{ stroke: 'var(--green)' }} />
                ) : s.status === 'failed' ? (
                  <IconCircleX size={22} color="var(--mui-palette-error-main, #f44336)" style={{ stroke: 'var(--red)' }} />
                ) : ['pending', 'unknown', 'replaced', 'cancelled', 'skipped'].includes(s.status) ? undefined : (
                  <CircularProgress size={18} />
                )
              }
            >
              {s.step.label}
            </StepLabel>
            <StepContent>
              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                <Typography variant="caption" color={s.status === 'failed' ? 'error' : 'text.secondary'}>
                  {s.error ?? STATUS_TEXT[s.status]}
                </Typography>
                {s.hash && (
                  <Link variant="caption" href={explorerTxUrl(chainId, s.hash)} target="_blank" rel="noopener noreferrer">
                    View transaction
                  </Link>
                )}
              </Box>
              {s.originalHash && s.originalHash !== s.hash && (
                <Link variant="caption" href={explorerTxUrl(chainId, s.originalHash)} target="_blank" rel="noopener noreferrer">
                  Original transaction
                </Link>
              )}
              {s.volatile && (
                <Typography variant="caption" display="block">
                  Keep this tab open. Reload recovery is unavailable.
                </Typography>
              )}
              {s.step.description && s.status === 'pending' && (
                <Typography variant="caption" color="text.secondary" display="block">
                  {s.step.description}
                </Typography>
              )}
            </StepContent>
          </Step>
        ))}
      </Stepper>
    </Box>
  );
}
