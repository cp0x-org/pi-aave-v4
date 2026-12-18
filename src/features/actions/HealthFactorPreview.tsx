import { Alert, Box, Stack, Typography } from '@mui/material';
import { ArrowRightAlt } from '@mui/icons-material';
import HealthFactor from 'components/HealthFactor';
import type { AccountDerived } from 'protocol/math/account';
import { WAD, valueToUsd } from 'protocol/math/units';
import { formatBps, formatUsd } from 'utils/format';

interface Props {
  before: AccountDerived;
  after?: AccountDerived;
  minimum?: bigint;
}

export const HF_WARNING = (WAD * 11n) / 10n;

/** before → after summary of the account for a pending action; flags dangerous outcomes. */
export default function HealthFactorPreview({ before, after, minimum }: Props) {
  const changed = !!after;
  const row = (label: string, b: React.ReactNode, a?: React.ReactNode) => (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', py: 0.75 }}>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Typography component="span" variant="body2" sx={{ color: changed ? 'text.secondary' : 'inherit' }}>
          {b}
        </Typography>
        {changed && (
          <>
            <ArrowRightAlt sx={{ color: 'text.secondary' }} fontSize="small" />
            <Typography component="span" variant="body2" fontWeight={600}>
              {a}
            </Typography>
          </>
        )}
      </Box>
    </Box>
  );
  const blocked = !!after && minimum !== undefined && after.healthFactor < minimum && after.totalDebtValueRay > 0n;
  const risky = !!after && !blocked && after.healthFactor < HF_WARNING && after.totalDebtValueRay > 0n;

  return (
    <Stack>
      {row(
        'Health factor',
        <HealthFactor value={before.healthFactor} variant="body2" />,
        after && <HealthFactor value={after.healthFactor} variant="body2" />
      )}
      {row('Borrowing power', formatUsd(valueToUsd(before.borrowingPowerValue)), after && formatUsd(valueToUsd(after.borrowingPowerValue)))}
      {row('Risk premium', formatBps(before.riskPremium), after && formatBps(after.riskPremium))}
      {row('Collateral', formatUsd(valueToUsd(before.totalCollateralValue)), after && formatUsd(valueToUsd(after.totalCollateralValue)))}
      {row('Debt', formatUsd(valueToUsd(before.totalDebtValue)), after && formatUsd(valueToUsd(after.totalDebtValue)))}
      {blocked && (
        <Alert severity="error" sx={{ mt: 1 }}>
          This action cannot proceed below a health factor of {Number(minimum) / Number(WAD)}.
        </Alert>
      )}
      {risky && (
        <Alert severity="warning" sx={{ mt: 1 }}>
          {after.healthFactor < WAD
            ? 'The position remains eligible for liquidation after this action.'
            : 'Health factor below 1.1. A small price move could trigger liquidation.'}
        </Alert>
      )}
    </Stack>
  );
}
