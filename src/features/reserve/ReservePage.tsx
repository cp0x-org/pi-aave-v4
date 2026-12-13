import { Link as RouterLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  Grid,
  IconButton,
  LinearProgress,
  Link,
  Paper,
  Skeleton,
  Stack,
  Tooltip,
  Typography
} from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { useMemo, useState } from 'react';
import { TokenIcon } from 'components/TokenIcon';
import { ChainIcon } from 'components/ChainIcon';
import { useCopyToClipboard } from 'hooks/useCopyToClipboard';
import { useSpokeMarkets } from 'hooks/useSpokeMarkets';
import { getHub, getSpoke } from 'config/deployments';
import { explorerAddressUrl, isSupportedChainId } from 'config/chains';
import { assetDisplay } from 'config/names';
import { apiEnabled } from 'api/hooks';
import { liquidationPenaltyRange } from 'protocol/math/account';
import { amountToUsd, min, rayToNumber, wadToNumber } from 'protocol/math/units';
import type { SimAction } from 'protocol/math/simulate';
import { formatAmount, formatBps, formatPercent, formatUsd, shortAddress } from 'utils/format';
import RateCurve from './RateCurve';
import PositionPanel from './PositionPanel';
import ActionsPanel from './ActionsPanel';
import ApyHistoryChart from './ApyHistoryChart';
import TopHolders from './TopHolders';
import { BorrowableAssets, SupportedCollateral } from './RelatedAssets';
import { BorrowApy, SupplyApy } from 'features/markets/ApyCell';
import RewardCampaigns from './RewardCampaigns';

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <Stack spacing={0.25} sx={{ overflowWrap: 'anywhere' }}>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="h4" component="div">
        {value}
      </Typography>
      {sub && (
        <Typography variant="caption" color="text.secondary">
          {sub}
        </Typography>
      )}
    </Stack>
  );
}

function Param({ label, value, tooltip }: { label: string; value: React.ReactNode; tooltip?: string }) {
  const row = (
    <Box
      sx={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'baseline',
        gap: 2,
        py: 1,
        overflowWrap: 'anywhere'
      }}
    >
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body2" component="div" sx={{ textAlign: 'right' }}>
        {value}
      </Typography>
    </Box>
  );
  return tooltip ? (
    <Tooltip title={tooltip} arrow placement="left">
      {row}
    </Tooltip>
  ) : (
    row
  );
}

function CapacityBar({
  label,
  used,
  cap,
  decimals,
  symbol,
  price
}: {
  label: string;
  used: bigint;
  cap: bigint | null;
  decimals: number;
  symbol: string;
  price: bigint;
}) {
  const pct = cap && cap > 0n ? Math.min(100, Number((used * 10_000n) / cap) / 100) : 0;
  return (
    <Box sx={{ py: 1 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
        <Typography variant="body2" color="text.secondary">
          {label}
        </Typography>
        <Typography variant="body2">{cap === null ? 'No cap' : `${pct.toFixed(0)}%`}</Typography>
      </Box>
      <LinearProgress
        variant="determinate"
        value={cap === null ? 0 : pct}
        sx={{
          height: 6,
          borderRadius: 'var(--r-pill)',
          bgcolor: 'var(--ring-track)',
          mb: 0.5,
          '& .MuiLinearProgress-bar': { borderRadius: 'inherit' }
        }}
      />
      <Typography variant="caption" color="text.secondary">
        {formatUsd(amountToUsd(used, decimals, price))}
        {cap !== null && ` of ${formatUsd(amountToUsd(cap, decimals, price))}`} · {formatAmount(used, decimals)}
        {cap !== null && ` of ${formatAmount(cap, decimals)}`} {symbol}
      </Typography>
    </Box>
  );
}

function AddressRow({ label, address, chainId }: { label: string; address: string; chainId: number }) {
  const { copySuccessMsg, copyToClipboard } = useCopyToClipboard();
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
      <Typography variant="caption" color="text.secondary" sx={{ minWidth: 48 }}>
        {label}
      </Typography>
      <Typography variant="caption" sx={{ overflowWrap: 'anywhere' }}>
        {shortAddress(address, 6)}
      </Typography>
      <Tooltip title={copySuccessMsg || 'Copy address'} placement="top">
        <IconButton size="small" onClick={() => copyToClipboard(address)} sx={{ p: 0.25, flexShrink: 0, color: 'text.secondary' }}>
          <ContentCopyIcon sx={{ fontSize: 14 }} />
        </IconButton>
      </Tooltip>
      <IconButton
        size="small"
        component="a"
        href={explorerAddressUrl(chainId, address)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="View on explorer"
        sx={{ p: 0.25, flexShrink: 0, color: 'text.secondary' }}
      >
        <OpenInNewIcon sx={{ fontSize: 14 }} />
      </IconButton>
    </Box>
  );
}

export default function ReservePage() {
  const { chainId: chainParam, spoke: spokeParam, reserveId: reserveParam } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const chainId = Number(chainParam);
  const spokeCfg = isSupportedChainId(chainId) && spokeParam ? getSpoke(chainId, spokeParam) : undefined;
  const reserveId = reserveParam !== undefined && /^\d+$/.test(reserveParam) ? BigInt(reserveParam) : undefined;
  const { data: markets, isLoading, error, refetch } = useSpokeMarkets(chainId, spokeCfg);
  const market = useMemo(() => markets?.find((m) => m.reserve.reserveId === reserveId), [markets, reserveId]);
  const action = searchParams.get('action');
  const [pending, setPending] = useState<SimAction | undefined>();

  if (!isSupportedChainId(chainId) || !spokeCfg || reserveId === undefined) {
    return (
      <Alert severity="error" action={<Button onClick={() => navigate('/supply')}>Back to markets</Button>}>
        Unknown market. Check the network, market address and reserve id in the URL.
      </Alert>
    );
  }
  if (error) {
    return (
      <Alert severity="error" action={<Button onClick={() => refetch()}>Retry</Button>}>
        Could not read the market from the RPC: {error.message.slice(0, 200)}
      </Alert>
    );
  }
  if (isLoading || !markets) {
    return (
      <Box>
        <Skeleton height={120} />
        <Skeleton height={300} />
      </Box>
    );
  }
  if (!market) {
    return (
      <Alert severity="error">
        Reserve #{reserveId.toString()} does not exist on {spokeCfg.name}.
      </Alert>
    );
  }

  const hub = getHub(chainId, market.reserve.hub);
  const d = assetDisplay(chainId, market.reserve.underlying, market.symbol);
  const dec = market.reserve.decimals;
  const totalBorrowed = market.totalDrawn + market.totalPremium;
  const borrowable = market.config.borrowable;
  const collateralOk = market.dynamic.collateralFactor > 0n;
  const penalty = liquidationPenaltyRange(market.dynamic.maxLiquidationBonus, market.liquidation.liquidationBonusFactor);
  const withdrawable = min(market.totalSupplied, market.hub.liquidity);
  const usd = (a: bigint) => formatUsd(amountToUsd(a, dec, market.price));
  const amt = (a: bigint) => `${formatAmount(a, dec)} ${d.symbol}`;

  return (
    <Box sx={{ padding: '8px 0' }}>
      <Button size="small" onClick={() => navigate(-1)} sx={{ mb: 1, textTransform: 'none' }}>
        ← Back
      </Button>

      {/* header */}
      <Paper sx={{ p: '20px 24px', mb: 3 }}>
        <Grid container alignItems="center" spacing={3}>
          <Grid size={{ xs: 12, md: 5 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <TokenIcon symbol={d.symbol} size={48} sx={{ flexShrink: 0 }} />
              <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                <Typography variant="h2">{d.name}</Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mt: 0.25 }}>
                  <Typography variant="h4" component="span" color="text.secondary">
                    {d.symbol}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    · {spokeCfg.name} on{' '}
                    <Link component={RouterLink} to={`/hub/${chainId}/${market.reserve.hub}`} underline="hover">
                      {hub?.name ?? shortAddress(market.reserve.hub)}
                    </Link>
                  </Typography>
                  <ChainIcon chainId={chainId} size={18} showName />
                  {market.config.paused && <Chip label="Paused" size="small" color="error" />}
                  {market.config.frozen && <Chip label="Frozen" size="small" color="warning" />}
                </Box>
              </Box>
            </Box>
            <Stack spacing={0.25} sx={{ mt: 1.5 }}>
              <AddressRow label="Asset" address={market.reserve.underlying} chainId={chainId} />
              <AddressRow label="Market" address={market.spoke} chainId={chainId} />
              <AddressRow label="Hub" address={market.reserve.hub} chainId={chainId} />
            </Stack>
          </Grid>
          <Grid size={{ xs: 12, md: 7 }}>
            <Grid container spacing={2}>
              <Grid size={{ xs: 6, sm: 3 }}>
                <Stat label="Total deposits" value={usd(market.totalSupplied)} sub={amt(market.totalSupplied)} />
              </Grid>
              {borrowable ? (
                <>
                  <Grid size={{ xs: 6, sm: 3 }}>
                    <Stat label="Total borrows" value={usd(totalBorrowed)} sub={amt(totalBorrowed)} />
                  </Grid>
                  <Grid size={{ xs: 6, sm: 3 }}>
                    <Stat label="Available liquidity" value={usd(market.availableLiquidity)} sub={amt(market.availableLiquidity)} />
                  </Grid>
                  <Grid size={{ xs: 6, sm: 3 }}>
                    <Stat
                      label="Utilisation"
                      value={formatPercent(rayToNumber(market.utilizationRay))}
                      sub={`Liquidity fee ${formatBps(market.hub.liquidityFee)}`}
                    />
                  </Grid>
                </>
              ) : (
                <>
                  <Grid size={{ xs: 6, sm: 3 }}>
                    <Stat label="Withdrawable liquidity" value={usd(withdrawable)} sub={amt(withdrawable)} />
                  </Grid>
                  <Grid size={{ xs: 6, sm: 3 }}>
                    <Stat
                      label="Deposit capacity"
                      value={market.line.addCap === null ? 'No cap' : usd(market.line.addCap)}
                      sub={market.line.addCap === null ? undefined : amt(market.line.addCap)}
                    />
                  </Grid>
                  <Grid size={{ xs: 6, sm: 3 }}>
                    <Stat label="Liquidity fee" value={formatBps(market.hub.liquidityFee)} />
                  </Grid>
                </>
              )}
            </Grid>
          </Grid>
        </Grid>
      </Paper>

      <Grid container spacing={3} alignItems="flex-start">
        <Grid size={{ xs: 12, md: 7 }}>
          {/* interest rates */}
          <Paper sx={{ p: 3, mb: 3 }}>
            <Typography variant="h4">{borrowable ? 'Interest rates' : 'Deposit rates'}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Current {borrowable ? 'deposit and borrow' : 'deposit'} interest rates for {d.symbol} in this reserve.
            </Typography>
            <Grid container spacing={2} sx={{ mb: apiEnabled() ? 2 : 0 }}>
              <Grid size={{ xs: 6 }}>
                <Stat label="Deposit APY" value={<SupplyApy market={market} variant="h4" />} />
              </Grid>
              {borrowable && (
                <Grid size={{ xs: 6 }}>
                  <Stat label="Borrow APY" value={<BorrowApy market={market} variant="h4" />} sub="Your rate adds your risk premium" />
                </Grid>
              )}
            </Grid>
            {apiEnabled() && (
              <ApyHistoryChart chainId={chainId} spoke={market.spoke} reserveId={market.reserve.reserveId} showBorrow={borrowable} />
            )}
          </Paper>

          {/* protocol parameters */}
          <Paper sx={{ p: 3, mb: 3 }}>
            <Typography variant="h4">Protocol parameters</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              Market parameters come from two protocol layers: the hub and the market.
            </Typography>
            <CapacityBar
              label="Total deposits"
              used={market.totalSupplied}
              cap={market.line.addCap}
              decimals={dec}
              symbol={d.symbol}
              price={market.price}
            />
            {borrowable && (
              <CapacityBar
                label="Total borrows"
                used={totalBorrowed}
                cap={market.line.drawCap}
                decimals={dec}
                symbol={d.symbol}
                price={market.price}
              />
            )}
            <Divider sx={{ my: 1 }} />
            <Param
              label="Hub"
              value={
                <Link component={RouterLink} to={`/hub/${chainId}/${market.reserve.hub}`} underline="hover">
                  {hub?.name ?? shortAddress(market.reserve.hub)}
                </Link>
              }
            />
            <Param label="Market" value={spokeCfg.name} />
            <Param
              label="Deposit capacity"
              value={market.line.addCap === null ? 'No cap' : `${amt(market.line.addCap)} · ${usd(market.line.addCap)}`}
            />
            {borrowable && (
              <Param
                label="Borrow capacity"
                value={market.line.drawCap === null ? 'No cap' : `${amt(market.line.drawCap)} · ${usd(market.line.drawCap)}`}
              />
            )}
            <Param
              label="Liquidation penalty"
              value={collateralOk ? `${formatBps(penalty.min)} - ${formatBps(penalty.max)}` : '—'}
              tooltip="Bonus paid to liquidators; grows from the minimum towards the maximum as the health factor falls"
            />
            <Param label="Use as collateral" value={collateralOk ? 'Supported' : 'Not supported'} />
            <Param
              label="Collateral factor"
              value={formatBps(market.dynamic.collateralFactor)}
              tooltip="Borrowing power per unit of collateral value"
            />
            <Param
              label="Collateral risk"
              value={formatBps(market.reserve.collateralRisk)}
              tooltip="Contributes to the risk premium of borrowers using this asset as collateral"
            />
            <Param
              label="Target health factor"
              value={wadToNumber(market.liquidation.targetHealthFactor).toFixed(2)}
              tooltip="Health factor liquidations aim to restore"
            />
          </Paper>

          {/* interest rate model */}
          {borrowable && market.hub.irData && (
            <Paper sx={{ p: 3, mb: 3 }}>
              <Typography variant="h4">Interest rate model</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                Borrow rates adjust automatically based on market utilisation.
              </Typography>
              <Grid container spacing={2} sx={{ mb: 2 }}>
                <Grid size={{ xs: 6, sm: 2.4 }}>
                  <Stat label="Utilisation rate" value={formatPercent(rayToNumber(market.utilizationRay))} />
                </Grid>
                <Grid size={{ xs: 6, sm: 2.4 }}>
                  <Stat label="Optimal utilisation" value={formatBps(market.hub.irData.optimalUsageRatio)} />
                </Grid>
                <Grid size={{ xs: 6, sm: 2.4 }}>
                  <Stat label="Slope below optimal" value={formatBps(market.hub.irData.rateGrowthBeforeOptimal)} />
                </Grid>
                <Grid size={{ xs: 6, sm: 2.4 }}>
                  <Stat label="Slope above optimal" value={formatBps(market.hub.irData.rateGrowthAfterOptimal)} />
                </Grid>
                <Grid size={{ xs: 6, sm: 2.4 }}>
                  <Stat label="Base borrow rate" value={formatBps(market.hub.irData.baseDrawnRate)} />
                </Grid>
              </Grid>
              <RateCurve ir={market.hub.irData} utilizationRay={market.utilizationRay} />
            </Paper>
          )}

          <SupportedCollateral market={market} spokeMarkets={markets} symbol={d.symbol} />
          <BorrowableAssets market={market} spokeMarkets={markets} symbol={d.symbol} />
          {apiEnabled() && <RewardCampaigns market={market} />}
          {apiEnabled() && <TopHolders chainId={chainId} spoke={market.spoke} reserveId={market.reserve.reserveId} symbol={d.symbol} />}
        </Grid>

        <Grid size={{ xs: 12, md: 5 }}>
          <Box sx={{ position: 'sticky', top: '24px' }}>
            <ActionsPanel chainId={chainId} spoke={spokeCfg} market={market} initialAction={action} onPendingChange={setPending} />
            <PositionPanel chainId={chainId} spoke={spokeCfg} market={market} pending={pending} />
          </Box>
        </Grid>
      </Grid>
    </Box>
  );
}
