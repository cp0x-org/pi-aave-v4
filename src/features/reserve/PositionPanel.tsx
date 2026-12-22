import { Box, Chip, Divider, Paper, Skeleton, Stack, Typography } from '@mui/material';
import { requiredHealthFactor } from 'features/actions/limits';
import HealthFactorPreview from 'features/actions/HealthFactorPreview';
import { useSpokeUser } from 'hooks/useUserPositions';
import { useViewAddress } from 'hooks/useWatchAddress';
import type { SpokeConfig } from 'config/deployments';
import type { SupportedChainId } from 'config/chains';
import type { SpokeMarket } from 'protocol/types';
import { computeAccount, reserveTotalDebt } from 'protocol/math/account';
import { accountInputs, simulate, type SimAction } from 'protocol/math/simulate';
import { amountToUsd } from 'protocol/math/units';
import { formatAmount, formatUsd, shortAddress } from 'utils/format';
import { assetDisplay } from 'config/names';

interface Props {
  chainId: number;
  spoke: SpokeConfig;
  market: SpokeMarket;
  /** pending action from the forms (stage 6) to preview */
  pending?: SimAction;
}

/** "Your position" card: balances on this reserve + account-level HF preview for the whole spoke. */
export default function PositionPanel({ chainId, spoke, market, pending }: Props) {
  const { address, isWatching } = useViewAddress();
  const { entry, isLoading } = useSpokeUser(chainId as SupportedChainId, spoke, address);

  if (!address) {
    return (
      <Paper sx={{ p: 3 }}>
        <Typography variant="h4" sx={{ mb: 2 }}>
          Your position
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
          Connect a wallet or use “Watch address” in the header to see your position on the {spoke.name} market.
        </Typography>
      </Paper>
    );
  }
  if (!entry || isLoading) {
    return (
      <Paper sx={{ p: 3 }}>
        <Typography variant="h4" sx={{ mb: 2 }}>
          Your position
        </Typography>
        <Skeleton height={28} />
        <Skeleton height={28} />
        <Skeleton height={28} />
      </Paper>
    );
  }

  const { markets, positions } = entry;
  const sym = assetDisplay(chainId, market.reserve.underlying, market.symbol).symbol;
  const mine = positions.reserves.find((r) => r.reserveId === market.reserve.reserveId);
  const debt = mine
    ? reserveTotalDebt(
        mine.position.drawnShares,
        markets.find((m) => m.reserve.reserveId === mine.reserveId)!.hub.drawnIndex,
        mine.premiumDebtRay
      )
    : 0n;
  const before = computeAccount(accountInputs(markets, positions));
  const sim = pending && pending.amount !== 0n ? simulate(markets, positions, pending) : undefined;

  return (
    <Paper sx={{ p: 3 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mb: 2 }}>
        <Typography variant="h4">Your position</Typography>
        <Chip
          size="small"
          variant="outlined"
          label={
            <>
              {isWatching ? 'Watching ' : ''}
              <span style={{ textTransform: 'none' }}>{shortAddress(address)}</span>
            </>
          }
        />
      </Box>
      <Stack spacing={1} sx={{ mb: 2, overflowWrap: 'anywhere' }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
          <Typography variant="body2" color="text.secondary">
            Deposited
          </Typography>
          <Box sx={{ textAlign: 'right' }}>
            <Typography variant="body2" component="div">
              {formatAmount(mine?.supplied ?? 0n, market.reserve.decimals, { compact: false })} {sym}
              {mine?.usingAsCollateral && mine.supplied > 0n && <Chip size="small" label="collateral" sx={{ ml: 1 }} color="success" />}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {formatUsd(amountToUsd(mine?.supplied ?? 0n, market.reserve.decimals, market.price))}
            </Typography>
          </Box>
        </Box>
        <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
          <Typography variant="body2" color="text.secondary">
            Borrowed
          </Typography>
          <Box sx={{ textAlign: 'right' }}>
            <Typography variant="body2">
              {formatAmount(debt, market.reserve.decimals, { compact: false })} {sym}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {formatUsd(amountToUsd(debt, market.reserve.decimals, market.price))}
            </Typography>
          </Box>
        </Box>
        <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
          <Typography variant="body2" color="text.secondary">
            Wallet balance
          </Typography>
          <Typography variant="body2" sx={{ textAlign: 'right' }}>
            {formatAmount(mine?.walletBalance ?? 0n, market.reserve.decimals, { compact: false })} {sym}
          </Typography>
        </Box>
      </Stack>
      <Divider sx={{ mb: 1 }} />
      <Typography variant="h5" sx={{ mb: 0.5, color: 'text.secondary', overflowWrap: 'anywhere' }}>
        {spoke.name} market account
      </Typography>
      <HealthFactorPreview
        before={before}
        after={sim?.after}
        minimum={pending ? requiredHealthFactor(pending.type, mine?.usingAsCollateral) : undefined}
      />
    </Paper>
  );
}
