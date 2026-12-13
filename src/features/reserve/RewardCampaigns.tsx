import { Chip, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { TokenIcon } from 'components/TokenIcon';
import { useReserveExtras } from 'api/hooks';
import { extrasKey } from 'api/queries';
import type { SpokeMarket } from 'protocol/types';
import { formatPercent } from 'utils/format';

/** Merkl reward campaigns attached to the reserve (optional API). */
export default function RewardCampaigns({ market }: { market: SpokeMarket }) {
  const { data } = useReserveExtras(market.chainId);
  const extras = data?.[extrasKey(market.spoke, market.reserve.reserveId)];
  const rows = [
    ...(extras?.supplyRewards ?? []).map((r) => ({ ...r, side: 'Deposit' })),
    ...(extras?.borrowRewards ?? []).map((r) => ({ ...r, side: 'Borrow' }))
  ];
  if (rows.length === 0) return null;
  return (
    <Paper sx={{ p: 3, mb: 3 }}>
      <Typography variant="h4">Reward campaigns</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Reward campaigns set up by Merkl. Claims are made on Merkl, not through this interface.
      </Typography>
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Reward asset</TableCell>
              <TableCell>Side</TableCell>
              <TableCell align="right">Reward APY</TableCell>
              <TableCell align="right">Status</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r, i) => {
              const active = Date.parse(r.endDate) > Date.now();
              return (
                <TableRow key={i}>
                  <TableCell>
                    <TokenIcon symbol={r.token} size={24} />
                    <Typography component="span" variant="body2" sx={{ ml: 1 }}>
                      {r.token}
                    </Typography>
                  </TableCell>
                  <TableCell>{r.side}</TableCell>
                  <TableCell align="right">{formatPercent(r.apy)}</TableCell>
                  <TableCell align="right">
                    <Chip
                      size="small"
                      color={active ? 'success' : 'default'}
                      label={active ? `Active until ${new Date(r.endDate).toLocaleDateString('en-GB')}` : 'Ended'}
                    />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
    </Paper>
  );
}
