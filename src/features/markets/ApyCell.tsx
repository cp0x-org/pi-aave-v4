import { Box, Tooltip, Typography } from '@mui/material';
import { useReserveExtras } from 'api/hooks';
import { extrasKey, type ReserveExtras } from 'api/queries';
import type { SpokeMarket } from 'protocol/types';
import { aprToApy } from 'protocol/math/rates';
import { formatPercent } from 'utils/format';

/** Returns the APY the same way pro.aave.com shows it: base on-chain APY + underlying yield + reward APY (supply), base − reward discount (borrow). */
export function useDisplayApy(market: SpokeMarket): {
  supply: number;
  borrow: number;
  extras?: ReserveExtras;
  baseOnly: boolean;
  supplyBase: number;
  borrowBase: number;
} {
  const { data, isError } = useReserveExtras(market.chainId);
  const extras = data?.[extrasKey(market.spoke, market.reserve.reserveId)];
  const supplyBase = aprToApy(market.supplyAprRay);
  const borrowBase = aprToApy(market.borrowAprRay);
  const supply = supplyBase + (extras?.underlyingApy ?? 0) + (extras?.supplyRewards.reduce((a, r) => a + r.apy, 0) ?? 0);
  const borrow = Math.max(0, borrowBase - (extras?.borrowRewards.reduce((a, r) => a + r.apy, 0) ?? 0));
  return { supply, borrow, extras, supplyBase, borrowBase, baseOnly: isError };
}

export function SupplyApy({ market, variant = 'body2' }: { market: SpokeMarket; variant?: 'body2' | 'h4' }) {
  const { baseOnly, supply, supplyBase, extras } = useDisplayApy(market);
  const notes: string[] = [];
  if (extras?.underlyingApy) notes.push(`Includes estimated underlying yield ${formatPercent(extras.underlyingApy)}`);
  for (const r of extras?.supplyRewards ?? [])
    notes.push(`Includes ${r.token} rewards ${formatPercent(r.apy)} (Merkl, until ${new Date(r.endDate).toLocaleDateString('en-GB')})`);
  const body = (
    <Box component="span" sx={{ display: 'inline-block' }}>
      <Typography variant={variant} component="span" fontWeight={600}>
        {formatPercent(supply)}
      </Typography>
      {baseOnly && (
        <Typography variant="caption" color="text.secondary" display="block">
          Base rate only
        </Typography>
      )}
      {notes.length > 0 && (
        <Typography variant="caption" color="text.secondary" display="block">
          {extras?.underlyingApy ? 'Includes underlying yield' : 'Includes rewards'}
        </Typography>
      )}
    </Box>
  );
  return notes.length ? (
    <Tooltip title={[`Base APY ${formatPercent(supplyBase)}`, ...notes].join(' · ')} arrow>
      {body}
    </Tooltip>
  ) : (
    body
  );
}

export function BorrowApy({ market, variant = 'body2' }: { market: SpokeMarket; variant?: 'body2' | 'h4' }) {
  const { baseOnly, borrow, borrowBase, extras } = useDisplayApy(market);
  const notes = (extras?.borrowRewards ?? []).map(
    (r) => `${r.token} borrow rewards −${formatPercent(r.apy)} (Merkl, until ${new Date(r.endDate).toLocaleDateString('en-GB')})`
  );
  const body = (
    <Box component="span" sx={{ display: 'inline-block' }}>
      <Typography variant={variant} component="span" fontWeight={600}>
        {formatPercent(borrow)}
      </Typography>
      {baseOnly && (
        <Typography variant="caption" color="text.secondary" display="block">
          Base rate only
        </Typography>
      )}
      {notes.length > 0 && (
        <Typography variant="caption" color="text.secondary" display="block">
          Includes rewards
        </Typography>
      )}
    </Box>
  );
  return (
    <Tooltip title={[`Base rate ${formatPercent(borrowBase)}; your rate adds your risk premium`, ...notes].join(' · ')} arrow>
      {body}
    </Tooltip>
  );
}
