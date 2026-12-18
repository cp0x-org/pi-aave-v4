import { HistorySource } from 'components/HistorySource';
import { useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Chip,
  Grid,
  Link,
  Paper,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useTheme
} from '@mui/material';
import { ChainIcon } from 'components/ChainIcon';
import { TokenIcon } from 'components/TokenIcon';
import { useAllMarkets, type MarketRow } from 'hooks/useSpokeMarkets';
import { getHub } from 'config/deployments';
import { explorerAddressUrl, explorerTxUrl, isSupportedChainId, type SupportedChainId } from 'config/chains';
import { assetDisplay } from 'config/names';
import { apiEnabled, useHubActivities, useHubHistory } from 'api/hooks';
import type { TimeWindow } from 'api/queries';
import { useDisplayApy } from 'features/markets/ApyCell';
import { amountToUsd } from 'protocol/math/units';
import { formatAmount, formatPercent, formatUsd, shortAddress } from 'utils/format';
import { getChainName } from 'utils/chains';

const WINDOWS: { key: TimeWindow; label: string }[] = [
  { key: 'LAST_DAY', label: '1D' },
  { key: 'LAST_WEEK', label: '1W' },
  { key: 'LAST_MONTH', label: '1M' },
  { key: 'LAST_SIX_MONTHS', label: '6M' },
  { key: 'LAST_YEAR', label: '1Y' },
  { key: 'ALL', label: 'All' }
];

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

/** One hub asset aggregated over the markets (spokes) that list it. */
interface HubAssetRow {
  assetId: bigint;
  symbol: string;
  name: string;
  decimals: number;
  price: bigint;
  /** hub-level totals (identical across spokes) */
  totalAdded: bigint;
  totalOwed: bigint;
  liquidity: bigint;
  /** reserve offering the best deposit APY / lowest borrow APY */
  bestDeposit?: MarketRow;
  bestBorrow?: MarketRow;
  depositMarkets: MarketRow[];
  borrowMarkets: MarketRow[];
}

function HubHistoryChart({ chainId, hub }: { chainId: number; hub: `0x${string}` }) {
  const theme = useTheme();
  const [win, setWin] = useState<TimeWindow>('LAST_MONTH');
  const { data, isLoading, asOf } = useHubHistory(chainId, hub, win);
  const chart = useMemo(() => {
    if (!data || data.length < 2) return null;
    const pts = [...data].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
    const t0 = Date.parse(pts[0].date);
    const t1 = Date.parse(pts[pts.length - 1].date);
    const max = Math.max(...pts.map((p) => p.depositsUsd), 1);
    const W = 640;
    const H = 200;
    const padL = 54;
    const padR = 12;
    const padT = 10;
    const padB = 24;
    const x = (t: number) => padL + ((t - t0) / Math.max(1, t1 - t0)) * (W - padL - padR);
    const y = (v: number) => padT + (1 - v / max) * (H - padT - padB);
    const line = (key: 'depositsUsd' | 'borrowsUsd' | 'availableLiquidityUsd') =>
      pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(Date.parse(p.date)).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' ');
    return {
      W,
      H,
      padL,
      padR,
      padT,
      padB,
      x,
      y,
      t0,
      t1,
      max,
      series: [
        { key: 'depositsUsd', label: 'Total deposits', color: theme.palette.primary.main, d: line('depositsUsd') },
        { key: 'borrowsUsd', label: 'Total borrowed', color: theme.palette.warning.dark, d: line('borrowsUsd') },
        { key: 'availableLiquidityUsd', label: 'Available liquidity', color: theme.palette.success.main, d: line('availableLiquidityUsd') }
      ]
    };
  }, [data, theme]);
  return (
    <Box>
      <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 1 }}>
        <ToggleButtonGroup size="small" exclusive value={win} onChange={(_, v) => v && setWin(v)}>
          {WINDOWS.map((w) => (
            <ToggleButton key={w.key} value={w.key} sx={{ px: 1.25, py: 0.25, textTransform: 'none' }}>
              {w.label}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      </Box>
      <HistorySource asOf={asOf} series />
      {chart ? (
        <>
          <svg viewBox={`0 0 ${chart.W} ${chart.H}`} width="100%" height={chart.H} role="img" aria-label="Hub history">
            {[0, 0.5, 1].map((k) => (
              <g key={k}>
                <line
                  x1={chart.padL}
                  x2={chart.W - chart.padR}
                  y1={chart.y(k * chart.max)}
                  y2={chart.y(k * chart.max)}
                  stroke={theme.palette.divider}
                />
                <text x={chart.padL - 6} y={chart.y(k * chart.max) + 4} fontSize={11} textAnchor="end" fill={theme.palette.text.secondary}>
                  {formatUsd(k * chart.max, { digits: 0 })}
                </text>
              </g>
            ))}
            <text x={chart.padL} y={chart.H - 6} fontSize={11} fill={theme.palette.text.secondary}>
              {new Date(chart.t0).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
            </text>
            <text x={chart.W - chart.padR} y={chart.H - 6} fontSize={11} textAnchor="end" fill={theme.palette.text.secondary}>
              Now
            </text>
            {chart.series.map((s) => (
              <path key={s.key} d={s.d} fill="none" stroke={s.color} strokeWidth={2} />
            ))}
          </svg>
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
            {chart.series.map((s) => (
              <Typography key={s.key} variant="caption" sx={{ color: s.color }}>
                ● {s.label}
              </Typography>
            ))}
          </Box>
        </>
      ) : (
        <Typography variant="caption" color="text.secondary">
          {isLoading ? 'Loading history…' : 'History unavailable.'}
        </Typography>
      )}
    </Box>
  );
}

function HubActivity({ chainId, hub }: { chainId: number; hub: `0x${string}` }) {
  const { data, asOf: activityTime, isError } = useHubActivities(chainId, hub);
  if (isError) return <HistorySource unavailable="Hub activity" />;
  if (!data || data.length === 0) return null;
  const LABEL: Record<string, string> = { Supply: 'Deposited', Withdraw: 'Withdrawn', Borrow: 'Borrowed', Repay: 'Repaid' };
  return (
    <Paper sx={{ p: 3, mb: 3 }}>
      <Typography variant="h4" sx={{ mb: 2 }}>
        Hub activity
      </Typography>
      <HistorySource asOf={activityTime} />
      <TableContainer>
        <Table size="small">
          <TableBody>
            {data.map((a, i) => (
              <TableRow key={i}>
                <TableCell>
                  <Typography variant="body2">
                    {LABEL[a.type] ?? a.type} {a.symbol}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {a.spokeName} · {a.user ? shortAddress(a.user) : ''}
                  </Typography>
                </TableCell>
                <TableCell align="right">
                  {a.amount && (
                    <Typography variant="body2">
                      {Number(a.amount).toLocaleString('en-US', { maximumFractionDigits: 4 })} {a.symbol}
                    </Typography>
                  )}
                  <Link href={explorerTxUrl(a.chainId || chainId, a.txHash)} target="_blank" rel="noopener noreferrer" variant="caption">
                    {new Date(a.timestamp).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  </Link>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Paper>
  );
}

function ApyOf({ row, side }: { row: MarketRow; side: 'supply' | 'borrow' }) {
  const apy = useDisplayApy(row);
  return <>{formatPercent(side === 'supply' ? apy.supply : apy.borrow)}</>;
}

export default function HubPage() {
  const { chainId: chainParam, address } = useParams();
  const navigate = useNavigate();
  const chainId = Number(chainParam);
  const hubCfg = isSupportedChainId(chainId) && address ? getHub(chainId, address) : undefined;
  const { rows, isLoading, errors } = useAllMarkets(isSupportedChainId(chainId) ? [chainId as SupportedChainId] : []);

  const assets = useMemo<HubAssetRow[]>(() => {
    if (!hubCfg) return [];
    const mine = rows.filter((r) => r.reserve.hub.toLowerCase() === hubCfg.address.toLowerCase());
    const byAsset = new Map<bigint, HubAssetRow>();
    for (const r of mine) {
      const d = assetDisplay(r.chainId, r.reserve.underlying, r.symbol);
      let a = byAsset.get(r.reserve.assetId);
      if (!a) {
        a = {
          assetId: r.reserve.assetId,
          symbol: d.symbol,
          name: d.name,
          decimals: r.reserve.decimals,
          price: r.price,
          totalAdded: r.hub.totalAdded,
          totalOwed: r.hub.totalDrawn + r.hub.totalPremium,
          liquidity: r.hub.liquidity,
          depositMarkets: [],
          borrowMarkets: []
        };
        byAsset.set(r.reserve.assetId, a);
      }
      if (r.canSupply) {
        a.depositMarkets.push(r);
        if (!a.bestDeposit || r.supplyAprRay > a.bestDeposit.supplyAprRay) a.bestDeposit = r;
      }
      if (r.config.borrowable) {
        a.borrowMarkets.push(r);
        if (!a.bestBorrow || r.borrowAprRay < a.bestBorrow.borrowAprRay) a.bestBorrow = r;
      }
    }
    return [...byAsset.values()].sort(
      (x, y) => amountToUsd(y.totalAdded, y.decimals, y.price) - amountToUsd(x.totalAdded, x.decimals, x.price)
    );
  }, [rows, hubCfg]);

  if (!isSupportedChainId(chainId) || !hubCfg) {
    return (
      <Alert severity="error" action={<Button onClick={() => navigate('/supply')}>Back to markets</Button>}>
        Unknown hub. Check the network and hub address in the URL.
      </Alert>
    );
  }

  const totals = assets.reduce(
    (acc, a) => {
      acc.deposits += amountToUsd(a.totalAdded, a.decimals, a.price);
      acc.borrows += amountToUsd(a.totalOwed, a.decimals, a.price);
      acc.liquidity += amountToUsd(a.liquidity, a.decimals, a.price);
      return acc;
    },
    { deposits: 0, borrows: 0, liquidity: 0 }
  );
  const utilization = totals.borrows + totals.liquidity > 0 ? totals.borrows / (totals.borrows + totals.liquidity) : 0;
  const markets = Array.from(
    new Set(rows.filter((r) => r.reserve.hub.toLowerCase() === hubCfg.address.toLowerCase()).map((r) => r.spokeName))
  );

  return (
    <Box sx={{ padding: '8px 0' }}>
      <Button size="small" onClick={() => navigate(-1)} sx={{ mb: 1, textTransform: 'none' }}>
        ← Back
      </Button>
      <Paper sx={{ p: '20px 24px', mb: 3 }}>
        <Grid container alignItems="center" spacing={3}>
          <Grid size={{ xs: 12, md: 4 }}>
            <Typography variant="h2" sx={{ overflowWrap: 'anywhere' }}>
              {hubCfg.name}
            </Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.5 }}>
              <Typography variant="body2" color="text.secondary">
                Hub on
              </Typography>
              <ChainIcon chainId={chainId} size={18} showName />
            </Box>
            <Typography variant="caption" color="text.secondary">
              <Link href={explorerAddressUrl(chainId, hubCfg.address)} target="_blank" rel="noopener noreferrer" color="inherit">
                {shortAddress(hubCfg.address, 6)}
              </Link>
            </Typography>
            <Box
              sx={{
                display: 'flex',
                gap: 0.5,
                flexWrap: 'wrap',
                mt: 1.5,
                '& .MuiChip-label': { whiteSpace: 'normal', overflowWrap: 'anywhere' }
              }}
            >
              {markets.map((m) => (
                <Chip
                  key={m}
                  size="small"
                  label={
                    <>
                      <span style={{ textTransform: 'none' }}>{m}</span> market
                    </>
                  }
                />
              ))}
            </Box>
          </Grid>
          <Grid size={{ xs: 12, md: 8 }}>
            {isLoading && assets.length === 0 ? (
              <Skeleton height={80} />
            ) : (
              <Grid container spacing={2}>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <Stat label="Total deposits" value={formatUsd(totals.deposits)} />
                </Grid>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <Stat label="Total borrows" value={formatUsd(totals.borrows)} />
                </Grid>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <Stat label="Available liquidity" value={formatUsd(totals.liquidity)} />
                </Grid>
                <Grid size={{ xs: 6, sm: 3 }}>
                  <Stat label="Utilization rate" value={formatPercent(utilization)} />
                </Grid>
              </Grid>
            )}
          </Grid>
        </Grid>
      </Paper>

      {errors.length > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          Could not load {errors.map((e) => e.spoke.name).join(', ')} from the RPC ({getChainName(chainId)}).
        </Alert>
      )}

      <Grid container spacing={3} alignItems="flex-start">
        <Grid size={{ xs: 12, md: 7 }}>
          {apiEnabled() && (
            <Paper sx={{ p: 3, mb: 3 }}>
              <Typography variant="h4" sx={{ mb: 1 }}>
                Hub history
              </Typography>
              <HubHistoryChart chainId={chainId} hub={hubCfg.address} />
            </Paper>
          )}
          <Paper sx={{ p: 3, mb: 3 }}>
            <Typography variant="h4">Deposit opportunities</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Hub assets you can deposit; APY shown for the best market of the hub.
            </Typography>
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Asset</TableCell>
                    <TableCell align="right">APY</TableCell>
                    <TableCell align="right">Total deposits</TableCell>
                    <TableCell align="right">Liquidity</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {assets
                    .filter((a) => a.bestDeposit)
                    .map((a) => (
                      <TableRow
                        key={a.assetId.toString()}
                        hover
                        sx={{ cursor: 'pointer' }}
                        onClick={() =>
                          navigate(`/market/${chainId}/${a.bestDeposit!.spoke}/${a.bestDeposit!.reserve.reserveId}?action=supply`)
                        }
                      >
                        <TableCell>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                            <TokenIcon symbol={a.symbol} size={28} />
                            <Box>
                              <Typography variant="body2">{a.name}</Typography>
                              <Typography variant="caption" color="text.secondary">
                                {a.symbol} · {a.depositMarkets.length} market{a.depositMarkets.length > 1 ? 's' : ''}
                              </Typography>
                            </Box>
                          </Box>
                        </TableCell>
                        <TableCell align="right">
                          <ApyOf row={a.bestDeposit!} side="supply" />
                        </TableCell>
                        <TableCell align="right">
                          <Typography variant="body2">{formatUsd(amountToUsd(a.totalAdded, a.decimals, a.price))}</Typography>
                          <Typography variant="caption" color="text.secondary">
                            {formatAmount(a.totalAdded, a.decimals)} {a.symbol}
                          </Typography>
                        </TableCell>
                        <TableCell align="right">
                          <Typography variant="body2">{formatUsd(amountToUsd(a.liquidity, a.decimals, a.price))}</Typography>
                          <Typography variant="caption" color="text.secondary">
                            {formatAmount(a.liquidity, a.decimals)} {a.symbol}
                          </Typography>
                        </TableCell>
                      </TableRow>
                    ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
          <Paper sx={{ p: 3, mb: 3 }}>
            <Typography variant="h4">Borrow opportunities</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Hub assets you can borrow; base APY shown for the cheapest market of the hub.
            </Typography>
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Asset</TableCell>
                    <TableCell align="right">APY</TableCell>
                    <TableCell align="right">Total borrows</TableCell>
                    <TableCell align="right">Available to borrow</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {assets
                    .filter((a) => a.bestBorrow)
                    .map((a) => (
                      <TableRow
                        key={a.assetId.toString()}
                        hover
                        sx={{ cursor: 'pointer' }}
                        onClick={() =>
                          navigate(`/market/${chainId}/${a.bestBorrow!.spoke}/${a.bestBorrow!.reserve.reserveId}?action=borrow`)
                        }
                      >
                        <TableCell>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                            <TokenIcon symbol={a.symbol} size={28} />
                            <Box>
                              <Typography variant="body2">{a.name}</Typography>
                              <Typography variant="caption" color="text.secondary">
                                {a.symbol} · {a.borrowMarkets.length} market{a.borrowMarkets.length > 1 ? 's' : ''}
                              </Typography>
                            </Box>
                          </Box>
                        </TableCell>
                        <TableCell align="right">
                          <ApyOf row={a.bestBorrow!} side="borrow" />
                        </TableCell>
                        <TableCell align="right">
                          <Typography variant="body2">{formatUsd(amountToUsd(a.totalOwed, a.decimals, a.price))}</Typography>
                          <Typography variant="caption" color="text.secondary">
                            {formatAmount(a.totalOwed, a.decimals)} {a.symbol}
                          </Typography>
                        </TableCell>
                        <TableCell align="right">
                          <Typography variant="body2">{formatUsd(amountToUsd(a.liquidity, a.decimals, a.price))}</Typography>
                          <Typography variant="caption" color="text.secondary">
                            {formatAmount(a.liquidity, a.decimals)} {a.symbol}
                          </Typography>
                        </TableCell>
                      </TableRow>
                    ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        </Grid>
        <Grid size={{ xs: 12, md: 5 }}>
          <Paper sx={{ p: 3, mb: 3 }}>
            <Typography variant="h4" sx={{ mb: 1 }}>
              Markets on this hub
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              Each market sets its own risk parameters (collateral factors, caps) on top of the hub's shared liquidity.
            </Typography>
            <Stack spacing={1}>
              {markets.map((m) => {
                const first = rows.find((r) => r.spokeName === m && r.reserve.hub.toLowerCase() === hubCfg.address.toLowerCase())!;
                const count = rows.filter((r) => r.spokeName === m && r.reserve.hub.toLowerCase() === hubCfg.address.toLowerCase()).length;
                return (
                  <Box
                    key={m}
                    sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 2, overflowWrap: 'anywhere' }}
                  >
                    <Link component={RouterLink} to={`/market/${chainId}/${first.spoke}/${first.reserve.reserveId}`} underline="hover">
                      {m}
                    </Link>
                    <Typography variant="caption" color="text.secondary" sx={{ textAlign: 'right' }}>
                      {count} asset{count > 1 ? 's' : ''} on this hub
                    </Typography>
                  </Box>
                );
              })}
            </Stack>
          </Paper>
          {apiEnabled() && <HubActivity chainId={chainId} hub={hubCfg.address} />}
        </Grid>
      </Grid>
      <Typography variant="caption" color="text.secondary">
        Hub totals come from the hub contract; utilization = borrows / (borrows + available liquidity).
      </Typography>
    </Box>
  );
}
