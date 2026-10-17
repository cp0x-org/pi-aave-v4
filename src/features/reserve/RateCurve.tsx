import { Box, Typography, useTheme } from '@mui/material';
import { useMemo } from 'react';
import type { InterestRateData } from 'protocol/types';
import { rateCurve } from 'protocol/math/rates';
import { rayToNumber } from 'protocol/math/units';

interface Props {
  ir: InterestRateData;
  /** current utilization, RAY */
  utilizationRay: bigint;
  height?: number;
}

/** Borrow-rate curve of the hub asset (interest rate strategy), drawn as inline SVG in theme colors. */
export default function RateCurve({ ir, utilizationRay, height = 220 }: Props) {
  const theme = useTheme();
  const points = useMemo(() => rateCurve(ir, 100), [ir]);
  const maxRate = Math.max(...points.map((p) => p.rate), 0.0001);
  const util = rayToNumber(utilizationRay);
  const W = 640;
  const H = height;
  const padL = 44;
  const padR = 12;
  const padT = 12;
  const padB = 28;
  const x = (u: number) => padL + u * (W - padL - padR);
  const y = (r: number) => padT + (1 - r / maxRate) * (H - padT - padB);
  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.usage).toFixed(1)},${y(p.rate).toFixed(1)}`).join(' ');
  const kink = Number(ir.optimalUsageRatio) / 1e4;
  const currentRate = points.reduce((acc, p) => (Math.abs(p.usage - util) < Math.abs(acc.usage - util) ? p : acc), points[0]).rate;
  const grid = theme.palette.divider;
  const accent = theme.palette.primary.main;
  const text = theme.palette.text.secondary;
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * maxRate);

  return (
    <Box>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label="Borrow rate curve">
        {yTicks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke={grid} strokeWidth={1} />
            <text x={padL - 6} y={y(t) + 4} fontSize={11} textAnchor="end" fill={text}>
              {(t * 100).toFixed(t * 100 >= 10 ? 0 : 1)}%
            </text>
          </g>
        ))}
        {[0, 0.25, 0.5, 0.75, 1].map((u) => (
          <text key={u} x={x(u)} y={H - 8} fontSize={11} textAnchor="middle" fill={text}>
            {(u * 100).toFixed(0)}%
          </text>
        ))}
        <line x1={x(kink)} x2={x(kink)} y1={padT} y2={H - padB} stroke={theme.palette.warning.dark} strokeDasharray="4 4" strokeWidth={1} />
        <text
          x={kink > 0.8 ? x(kink) - 4 : x(kink) + 4}
          y={padT + 10}
          fontSize={11}
          fill={theme.palette.warning.dark}
          textAnchor={kink > 0.8 ? 'end' : 'start'}
        >
          optimal {(kink * 100).toFixed(0)}%
        </text>
        <path d={path} fill="none" stroke={accent} strokeWidth={2.5} />
        <line x1={x(util)} x2={x(util)} y1={padT} y2={H - padB} stroke={accent} strokeOpacity={0.4} strokeWidth={1} />
        <circle cx={x(util)} cy={y(currentRate)} r={5} fill={accent} stroke={theme.palette.background.paper} strokeWidth={2} />
      </svg>
      <Typography variant="caption" color="text.secondary">
        Borrow rate vs. utilization of the hub asset. Current utilization {(util * 100).toFixed(2)}% → base rate{' '}
        {(currentRate * 100).toFixed(2)}% APR.
      </Typography>
    </Box>
  );
}
