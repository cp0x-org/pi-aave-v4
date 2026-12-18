import { HistorySource } from 'components/HistorySource';
import { Chip, Link, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import type { Address } from 'viem';
import { useActivities } from 'api/hooks';
import { explorerTxUrl } from 'config/chains';
import { formatUsd } from 'utils/format';
import { getChainName } from 'utils/chains';

const LABEL: Record<string, string> = { Supply: 'Deposit', Withdraw: 'Withdraw', Borrow: 'Borrow', Repay: 'Repay' };

/** Recent on-chain activity of the address (optional API). */
export default function ActivityList({ user, chainIds }: { user: Address; chainIds: number[] }) {
  const { data, isLoading, asOf, isError } = useActivities(user, chainIds);
  if (isError) return <HistorySource unavailable="Account activity" />;
  if (!isLoading && (!data || data.items.length === 0)) return null;
  return (
    <Paper sx={{ p: 3, mb: 3 }}>
      <Typography variant="h4" sx={{ mb: 2 }}>
        Activity
      </Typography>
      <HistorySource asOf={asOf} />
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Action</TableCell>
              <TableCell>Market</TableCell>
              <TableCell align="right">Amount</TableCell>
              <TableCell align="right">Date</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {(data?.items ?? []).map((a) => (
              <TableRow key={a.txHash + a.type + a.timestamp}>
                <TableCell>
                  <Chip size="small" label={LABEL[a.type] ?? a.type} />
                </TableCell>
                <TableCell>
                  {a.spokeName}
                  <Typography variant="caption" color="text.secondary" display="block">
                    {getChainName(a.chainId)}
                  </Typography>
                </TableCell>
                <TableCell align="right">
                  {a.amount && (
                    <>
                      <Typography variant="body2">
                        {Number(a.amount).toLocaleString('en-US', { maximumFractionDigits: 4 })} {a.symbol}
                      </Typography>
                      {a.amountUsd !== undefined && (
                        <Typography variant="caption" color="text.secondary">
                          {formatUsd(a.amountUsd)}
                        </Typography>
                      )}
                    </>
                  )}
                </TableCell>
                <TableCell align="right">
                  <Link href={explorerTxUrl(a.chainId || chainIds[0], a.txHash)} target="_blank" rel="noopener noreferrer" variant="body2">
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
