import { HistorySource } from 'components/HistorySource';
import { useMemo, useState } from 'react';
import { Box, ToggleButton, ToggleButtonGroup, Typography, useTheme } from '@mui/material';
import type { Address } from 'viem';
import { useApyHistory } from 'api/hooks';
import type { TimeWindow } from 'api/queries';

const WINDOWS: { key: TimeWindow; label: string }[] = [
  { key: 'LAST_DAY', label: '1D' },
  { key: 'LAST_WEEK', label: '1W' },
  { key: 'LAST_MONTH', label: '1M' },
  { key: 'LAST_SIX_MONTHS', label: '6M' },
  { key: 'LAST_YEAR', label: '1Y' },
  { key: 'ALL', label: 'All' }
];

interface Props {
  chainId: number;
  spoke: Address;
  reserveId: bigint;
  showBorrow: boolean;
}

/** Historical supply/borrow APY (from the optional API) as an inline SVG line chart. */
export default function ApyHistoryChart({ chainId, spoke, reserveId, showBorrow }: Props) {
  const theme = useTheme();
  const [win, setWin] = useState<TimeWindow>('LAST_MONTH');
  const { data, isLoading, isError, asOf } = useApyHistory(chainId, spoke, reserveId, win);

  const chart = useMemo(() => {
    if (!data) return null;
    const series = [
      { key: 'supply', color: theme.palette.primary.main, points: data.supply },
      ...(showBorrow ? [{ key: 'borrow', color: theme.palette.warning.dark, points: data.borrow }] : [])
    ].filter((s) => s.points.length > 1);
    if (series.length === 0) return null;
    const all = series.flatMap((s) => s.points);
    const t0 = Math.min(...all.map((p) => Date.parse(p.date)));
    const t1 = Math.max(...all.map((p) => Date.parse(p.date)));
    const maxRate = Math.max(...all.map((p) => p.rate), 0.0001);
    const W = 640;
    const H = 200;
    const padL = 44;
    const padR = 12;
    const padT = 10;
    const padB = 24;
    const x = (t: number) => padL + (t1 === t0 ? 0 : ((t - t0) / (t1 - t0)) * (W - padL - padR));
    const y = (r: number) => padT + (1 - r / maxRate) * (H - padT - padB);
    const paths = series.map((s) => ({
      ...s,
      d: s.points
        .slice()
        .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
        .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(Date.parse(p.date)).toFixed(1)},${y(p.rate).toFixed(1)}`)
        .join(' ')
    }));
    const ticks = [0, 0.5, 1].map((k) => k * maxRate);
    const fmtDate = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    return { W, H, padL, padR, padT, padB, paths, ticks, y, x, t0, t1, fmtDate };
  }, [data, showBorrow, theme]);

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
        <svg viewBox={`0 0 ${chart.W} ${chart.H}`} width="100%" height={chart.H} role="img" aria-label="APY history">
          {chart.ticks.map((t) => (
            <g key={t}>
              <line x1={chart.padL} x2={chart.W - chart.padR} y1={chart.y(t)} y2={chart.y(t)} stroke={theme.palette.divider} />
              <text x={chart.padL - 6} y={chart.y(t) + 4} fontSize={11} textAnchor="end" fill={theme.palette.text.secondary}>
                {(t * 100).toFixed(t * 100 >= 10 ? 0 : 1)}%
              </text>
            </g>
          ))}
          <text x={chart.padL} y={chart.H - 6} fontSize={11} fill={theme.palette.text.secondary}>
            {chart.fmtDate(chart.t0)}
          </text>
          <text x={chart.W - chart.padR} y={chart.H - 6} fontSize={11} textAnchor="end" fill={theme.palette.text.secondary}>
            Now
          </text>
          {chart.paths.map((p) => (
            <path key={p.key} d={p.d} fill="none" stroke={p.color} strokeWidth={2} />
          ))}
        </svg>
      ) : (
        <Typography variant="caption" color="text.secondary">
          {isLoading ? 'Loading history…' : isError ? 'Rate history unavailable (API unreachable).' : 'No history yet.'}
        </Typography>
      )}
      <Box sx={{ display: 'flex', gap: 2, mt: 0.5 }}>
        <Typography variant="caption" sx={{ color: theme.palette.primary.main }}>
          ● Deposit
        </Typography>
        {showBorrow && (
          <Typography variant="caption" sx={{ color: theme.palette.warning.dark }}>
            ● Borrow
          </Typography>
        )}
      </Box>
    </Box>
  );
}
