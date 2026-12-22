import { HistorySource } from 'components/HistorySource';
import { Link, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import type { Address } from 'viem';
import { useReserveHolders } from 'api/hooks';
import { explorerAddressUrl } from 'config/chains';
import { formatPercent, formatUsd, shortAddress } from 'utils/format';

/** Largest depositors of a reserve (optional API). */
export default function TopHolders({
  chainId,
  spoke,
  reserveId,
  symbol
}: {
  chainId: number;
  spoke: Address;
  reserveId: bigint;
  symbol: string;
}) {
  const { data, isLoading, asOf, isError } = useReserveHolders(chainId, spoke, reserveId);
  if (isError) return <HistorySource unavailable="Top depositors" />;
  if (!isLoading && (!data || data.length === 0)) return null;
  return (
    <Paper sx={{ p: 3, mb: 3 }}>
      <Typography variant="h4">Top depositors</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Distribution of total supplied assets across the largest depositors.
      </Typography>
      <HistorySource asOf={asOf} />
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Holder</TableCell>
              <TableCell align="right">Share of deposits</TableCell>
              <TableCell align="right">Deposited</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {(data ?? []).map((h) => (
              <TableRow key={h.address}>
                <TableCell>
                  <Link href={explorerAddressUrl(chainId, h.address)} target="_blank" rel="noopener noreferrer">
                    {shortAddress(h.address)}
                  </Link>
                </TableCell>
                <TableCell align="right">{formatPercent(h.weight)}</TableCell>
                <TableCell align="right">
                  <Typography variant="body2">
                    {Number(h.amount).toLocaleString('en-US', { maximumFractionDigits: 2 })} {symbol}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {formatUsd(h.amountUsd)}
                  </Typography>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Paper>
  );
}
