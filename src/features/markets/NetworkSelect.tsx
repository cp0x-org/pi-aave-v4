import { Box, MenuItem, TextField } from '@mui/material';
import { IconWorld } from '@tabler/icons-react';
import { ChainIcon } from 'components/ChainIcon';
import { CHAINS, type ChainSelection } from 'config/chains';

const AllLabel = () => (
  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
    <IconWorld size={20} />
    All networks
  </Box>
);

export default function NetworkSelect({ value, onChange }: { value: ChainSelection; onChange: (c: ChainSelection) => void }) {
  return (
    <TextField
      select
      fullWidth
      size="small"
      label="Network"
      value={value}
      onChange={(e) => onChange(e.target.value === 'all' ? 'all' : (Number(e.target.value) as ChainSelection))}
      slotProps={{ select: { renderValue: (v) => (v === 'all' ? <AllLabel /> : <ChainIcon chainId={Number(v)} showName size={20} />) } }}
    >
      <MenuItem value="all">
        <AllLabel />
      </MenuItem>
      {Object.values(CHAINS).map((c) => (
        <MenuItem key={c.id} value={c.id}>
          <ChainIcon chainId={c.id} showName size={20} />
        </MenuItem>
      ))}
    </TextField>
  );
}
