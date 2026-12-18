import { Typography } from '@mui/material';

export function HistorySource({ asOf, unavailable, series }: { asOf?: string; unavailable?: string; series?: boolean }) {
  if (!asOf && !unavailable) return null;
  return (
    <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1, overflowWrap: 'anywhere' }}>
      {unavailable
        ? unavailable + ' unavailable.'
        : 'On-chain history · ' +
          (series ? 'hourly snapshots · ' : '') +
          new Date(asOf!).toISOString().slice(0, 16).replace('T', ' ') +
          ' UTC'}
    </Typography>
  );
}
