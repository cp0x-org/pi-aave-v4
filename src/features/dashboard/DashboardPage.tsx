import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Chip,
  Grid,
  Paper,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography
} from '@mui/material';
import { ChainIcon } from 'components/ChainIcon';
import { TokenIcon } from 'components/TokenIcon';
import HealthFactor from 'components/HealthFactor';
import CollateralSwitch from 'features/actions/CollateralSwitch';
import NetworkSelect from 'features/markets/NetworkSelect';
import { Link as RouterLink } from 'react-router-dom';
import { chainIdsFor } from 'config/chains';
import { getChainName } from 'utils/chains';
import { useSelectedChain } from 'hooks/useSelectedChain';
import { useUserPositions, type SpokeUserData } from 'hooks/useUserPositions';
import { useViewAddress } from 'hooks/useWatchAddress';
import { getHub } from 'config/deployments';
import { computeAccount, reserveTotalDebt } from 'protocol/math/account';
import { accountInputs } from 'protocol/math/simulate';
import { aprToApy, userBorrowRateRay } from 'protocol/math/rates';
import { amountToUsd, valueToUsd } from 'protocol/math/units';
import { formatAmount, formatBps, formatPercent, formatUsd, shortAddress } from 'utils/format';
import { assetDisplay } from 'config/names';
import ActivityList from './ActivityList';
import { apiEnabled } from 'api/hooks';

function Stat({ label, value, tooltip }: { label: string; value: React.ReactNode; tooltip?: string }) {
  const body = (
    <Stack spacing={0.5}>
      <Typography variant="h4" component="div">
        {value}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
    </Stack>
  );
  return tooltip ? (
    <Tooltip title={tooltip} arrow placement="top">
      <Box>{body}</Box>
    </Tooltip>
  ) : (
    body
  );
}

function SpokeCard({ data }: { data: SpokeUserData }) {
  const navigate = useNavigate();
  const { spoke, markets, positions, chainId } = data;
  const derived = computeAccount(accountInputs(markets, positions));
  const supplies = positions.reserves.filter((r) => r.supplied > 0n);
  const borrows = positions.reserves.filter((r) => r.borrowing && (r.drawnDebt > 0n || r.premiumDebtRay > 0n));
  const marketOf = (id: bigint) => markets.find((m) => m.reserve.reserveId === id)!;
  const hubNames = Array.from(new Set(markets.map((m) => getHub(chainId, m.reserve.hub)?.name).filter(Boolean))).join(', ');
  const suppliedUsd = supplies.reduce(
    (acc, r) => acc + amountToUsd(r.supplied, marketOf(r.reserveId).reserve.decimals, marketOf(r.reserveId).price),
    0
  );
  const debtUsd = valueToUsd(derived.totalDebtValue);
  const link = (r: { reserveId: bigint }, action: string) => `/market/${chainId}/${spoke.address}/${r.reserveId}?action=${action}`;

  return (
    <Paper sx={{ p: 3, mb: 3 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2, flexWrap: 'wrap' }}>
        <Typography variant="h3" sx={{ overflowWrap: 'anywhere' }}>
          {spoke.name} market
        </Typography>
        <Chip
          size="small"
          clickable
          component={RouterLink}
          to={`/hub/${chainId}/${markets[0]?.reserve.hub ?? ''}`}
          label={
            <>
              <span style={{ textTransform: 'none' }}>{hubNames}</span> hub
            </>
          }
          sx={{ '& .MuiChip-label': { whiteSpace: 'normal', overflowWrap: 'anywhere' } }}
        />
        <ChainIcon chainId={chainId} size={18} showName />
      </Box>
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid size={{ xs: 6, md: 2.4 }}>
          <Stat
            label="Health factor"
            value={<HealthFactor value={positions.account.healthFactor} variant="h4" />}
            tooltip="Liquidation starts below 1.0. Computed on-chain per spoke."
          />
        </Grid>
        <Grid size={{ xs: 6, md: 2.4 }}>
          <Stat label="Net worth" value={formatUsd(suppliedUsd - debtUsd)} />
        </Grid>
        <Grid size={{ xs: 6, md: 2.4 }}>
          <Stat label="Deposited" value={formatUsd(suppliedUsd)} />
        </Grid>
        <Grid size={{ xs: 6, md: 2.4 }}>
          <Stat label="Borrowed" value={formatUsd(debtUsd)} />
        </Grid>
        <Grid size={{ xs: 6, md: 2.4 }}>
          <Stat
            label="Borrowing power"
            value={
              <>
                {formatUsd(valueToUsd(derived.borrowingPowerValue))}
                <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 0.75 }}>
                  {derived.borrowCapacityValue > 0n
                    ? `${((1 - Number(derived.borrowingPowerValue) / Number(derived.borrowCapacityValue)) * 100).toFixed(0)}% used`
                    : ''}
                </Typography>
              </>
            }
            tooltip={`Risk premium ${formatBps(positions.account.riskPremium)} · avg. collateral factor ${formatPercent(Number(derived.avgCollateralFactor) / 1e18)}`}
          />
        </Grid>
      </Grid>

      {supplies.length > 0 && (
        <Box sx={{ mb: 2 }}>
          <Typography variant="h5" sx={{ mb: 1, color: 'text.secondary' }}>
            Deposits
          </Typography>
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Asset</TableCell>
                  <TableCell align="right">Balance</TableCell>
                  <TableCell align="right">APY</TableCell>
                  <TableCell align="right">Collateral</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {supplies.map((r) => {
                  const m = marketOf(r.reserveId);
                  return (
                    <TableRow key={r.reserveId.toString()} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(link(r, 'withdraw'))}>
                      <TableCell>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                          <TokenIcon symbol={assetDisplay(chainId, m.reserve.underlying, m.symbol).symbol} size={26} />
                          {assetDisplay(chainId, m.reserve.underlying, m.symbol).symbol}
                        </Box>
                      </TableCell>
                      <TableCell align="right">
                        <Typography variant="body2">
                          {formatAmount(r.supplied, m.reserve.decimals, { compact: false })}{' '}
                          {assetDisplay(chainId, m.reserve.underlying, m.symbol).symbol}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {formatUsd(amountToUsd(r.supplied, m.reserve.decimals, m.price))}
                        </Typography>
                      </TableCell>
                      <TableCell align="right">{formatPercent(aprToApy(m.supplyAprRay))}</TableCell>
                      <TableCell align="right">
                        <CollateralSwitch chainId={chainId} entry={data} market={m} userReserve={r} user={positions.user} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </Box>
      )}

      {borrows.length > 0 && (
        <Box>
          <Typography variant="h5" sx={{ mb: 1, color: 'text.secondary' }}>
            Borrows
          </Typography>
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Asset</TableCell>
                  <TableCell align="right">Debt</TableCell>
                  <TableCell align="right">Your rate</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {borrows.map((r) => {
                  const m = marketOf(r.reserveId);
                  const debt = reserveTotalDebt(r.position.drawnShares, m.hub.drawnIndex, r.premiumDebtRay);
                  return (
                    <TableRow key={r.reserveId.toString()} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(link(r, 'repay'))}>
                      <TableCell>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                          <TokenIcon symbol={assetDisplay(chainId, m.reserve.underlying, m.symbol).symbol} size={26} />
                          {assetDisplay(chainId, m.reserve.underlying, m.symbol).symbol}
                        </Box>
                      </TableCell>
                      <TableCell align="right">
                        <Tooltip
                          title={`Drawn ${formatAmount(r.drawnDebt, m.reserve.decimals, { compact: false })} + premium ${formatAmount(debt - r.drawnDebt, m.reserve.decimals, { compact: false })}`}
                          arrow
                        >
                          <Box>
                            <Typography variant="body2">
                              {formatAmount(debt, m.reserve.decimals, { compact: false })}{' '}
                              {assetDisplay(chainId, m.reserve.underlying, m.symbol).symbol}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              {formatUsd(amountToUsd(debt, m.reserve.decimals, m.price))}
                            </Typography>
                          </Box>
                        </Tooltip>
                      </TableCell>
                      <TableCell align="right">
                        <Tooltip
                          title={`Base ${formatPercent(aprToApy(m.borrowAprRay))} × (1 + premium ${formatBps(positions.account.riskPremium)})`}
                          arrow
                        >
                          <span>{formatPercent(aprToApy(userBorrowRateRay(m.borrowAprRay, positions.account.riskPremium)))}</span>
                        </Tooltip>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </Box>
      )}
    </Paper>
  );
}

export default function DashboardPage() {
  const [chain, setChain] = useSelectedChain();
  const chainIds = chainIdsFor(chain);
  const { address, isWatching } = useViewAddress();
  const { withPositions, isLoading, isFetched, errors, refetch } = useUserPositions(chainIds, address);

  return (
    <Box sx={{ width: '100%' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 2, mb: 2 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <Typography variant="h3">Dashboard</Typography>
          {address && (
            <Chip
              size="small"
              label={
                <>
                  {isWatching ? 'Watching ' : ''}
                  <span style={{ textTransform: 'none' }}>{shortAddress(address)}</span>
                </>
              }
              variant="outlined"
            />
          )}
        </Box>
        <Box sx={{ minWidth: 220 }}>
          <NetworkSelect value={chain} onChange={setChain} />
        </Box>
      </Box>

      {!address && (
        <Alert severity="info">
          Connect a wallet or use “Watch address” in the header to see positions on every Aave V4 market of the selected networks.
        </Alert>
      )}

      {errors.length > 0 && (
        <Alert
          severity="warning"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={refetch}>
              Retry
            </Button>
          }
        >
          Could not load {errors.map((e) => `${e.spoke.name} (${getChainName(e.chainId)})`).join(', ')} from the RPC.
        </Alert>
      )}

      {address && isLoading && withPositions.length === 0 && (
        <Paper sx={{ p: 3 }}>
          <Skeleton height={32} width={240} />
          <Skeleton height={80} />
          <Skeleton height={120} />
        </Paper>
      )}

      {withPositions.map((d) => (
        <SpokeCard key={`${d.chainId}-${d.spoke.address}`} data={d} />
      ))}

      {address && apiEnabled() && <ActivityList user={address} chainIds={chainIds} />}

      {address && isFetched && !isLoading && withPositions.length === 0 && errors.length === 0 && (
        <Paper sx={{ p: 3 }}>
          <Typography color="text.secondary">No Aave V4 positions found for this address on the selected networks.</Typography>
        </Paper>
      )}
    </Box>
  );
}
