import { Box, Chip, Link, TableCell, TableSortLabel, Tooltip, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { ChainIcon } from 'components/ChainIcon';
import { getChainName } from 'utils/chains';
import { UnfoldMore } from '@mui/icons-material';
import type { ReactNode } from 'react';
import { TokenIcon } from 'components/TokenIcon';
import { assetDisplay } from 'config/names';
import type { MarketRow } from 'hooks/useSpokeMarkets';
import { amountToUsd } from 'protocol/math/units';
import { formatAmount, formatUsd } from 'utils/format';
import type { SortOrder } from './useMarketFilters';

export function SortHeader<K extends string>({
  field,
  label,
  sortField,
  sortOrder,
  onSort,
  align = 'left',
  tooltip
}: {
  field: K;
  label: ReactNode;
  sortField: K;
  sortOrder: SortOrder;
  onSort: (f: K) => void;
  align?: 'left' | 'right';
  tooltip?: string;
}) {
  const content = (
    <TableSortLabel
      active={sortField === field}
      direction={sortField === field ? sortOrder : 'desc'}
      onClick={() => onSort(field)}
      IconComponent={sortField === field ? undefined : UnfoldMore}
      sx={{ '.MuiTableSortLabel-icon': { opacity: 1, visibility: 'visible' } }}
    >
      {label}
    </TableSortLabel>
  );
  return (
    <TableCell align={align}>
      {tooltip ? (
        <Tooltip title={tooltip} arrow>
          {content}
        </Tooltip>
      ) : (
        content
      )}
    </TableCell>
  );
}

export const AssetCell = ({ row }: { row: MarketRow }) => {
  const d = assetDisplay(row.chainId, row.reserve.underlying, row.symbol);
  return (
    <TableCell>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <TokenIcon symbol={d.symbol} size={30} />
        <Box>
          <Typography variant="body2" fontWeight={600}>
            {d.name}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {d.symbol}
          </Typography>
        </Box>
      </Box>
    </TableCell>
  );
};

export const MarketCell = ({ row }: { row: MarketRow }) => (
  <TableCell>
    <Typography variant="body2">{row.spokeName}</Typography>
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
      <ChainIcon chainId={row.chainId} size={14} />
      <Typography variant="caption" color="text.secondary">
        {getChainName(row.chainId)} ·{' '}
        <Link
          component={RouterLink}
          to={`/hub/${row.chainId}/${row.reserve.hub}`}
          onClick={(e) => e.stopPropagation()}
          underline="hover"
          color="inherit"
        >
          {row.hubName} hub
        </Link>
      </Typography>
    </Box>
  </TableCell>
);

export const AmountCell = ({ amount, row, align = 'right' }: { amount: bigint; row: MarketRow; align?: 'left' | 'right' }) => (
  <TableCell align={align}>
    <Typography variant="body2">
      {formatAmount(amount, row.reserve.decimals)} {assetDisplay(row.chainId, row.reserve.underlying, row.symbol).symbol}
    </Typography>
    <Typography variant="caption" color="text.secondary">
      {formatUsd(amountToUsd(amount, row.reserve.decimals, row.price))}
    </Typography>
  </TableCell>
);

export const CapCell = ({ remaining, row }: { remaining: bigint | null; row: MarketRow }) =>
  remaining === null ? (
    <TableCell align="right">
      <Typography variant="body2" color="text.secondary">
        No cap
      </Typography>
    </TableCell>
  ) : (
    <AmountCell amount={remaining} row={row} />
  );

export const StatusCell = ({ row }: { row: MarketRow }) => (
  <TableCell>
    <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
      {row.config.paused && <Chip label="Paused" size="small" color="error" />}
      {row.config.frozen && <Chip label="Frozen" size="small" color="warning" />}
      {!row.line.active && <Chip label="Inactive" size="small" color="error" />}
      {row.line.halted && <Chip label="Halted" size="small" color="warning" />}
      {!row.config.paused && !row.config.frozen && row.line.active && !row.line.halted && (
        <Chip label="Active" size="small" color="success" />
      )}
    </Box>
  </TableCell>
);

/** Capacity filled: used / cap as a percentage (or "No cap"). */
export const CapacityCell = ({ used, cap }: { used: bigint; cap: bigint | null }) => (
  <TableCell align="right">
    <Typography variant="body2" color={cap === null ? 'text.secondary' : 'text.primary'}>
      {cap === null ? 'No cap' : cap === 0n ? '—' : `${Math.min(100, Number((used * 10_000n) / cap) / 100).toFixed(0)}%`}
    </Typography>
  </TableCell>
);
