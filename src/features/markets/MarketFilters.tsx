import { Autocomplete, Chip, Grid, TextField } from '@mui/material';
import type { ChainSelection } from 'config/chains';
import NetworkSelect from './NetworkSelect';
import type { MarketFilterState } from './useMarketFilters';

interface Props {
  chain: ChainSelection;
  onChainChange: (c: ChainSelection) => void;
  filters: MarketFilterState;
  onChange: (f: MarketFilterState) => void;
  hubOptions: string[];
  spokeOptions: string[];
}

export default function MarketFilters({ chain, onChainChange, filters, onChange, hubOptions, spokeOptions }: Props) {
  return (
    <Grid container spacing={2} sx={{ mb: 2 }}>
      <Grid size={{ xs: 12, sm: 6, md: 3 }}>
        <TextField
          fullWidth
          size="small"
          label="Search asset"
          placeholder="Symbol, name or address"
          value={filters.search}
          onChange={(e) => onChange({ ...filters, search: e.target.value })}
          slotProps={{ htmlInput: { 'aria-label': 'search asset' } }}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 2.5 }}>
        <NetworkSelect value={chain} onChange={onChainChange} />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 3 }}>
        <Autocomplete
          multiple
          size="small"
          options={hubOptions}
          value={filters.hubs}
          onChange={(_, hubs) => onChange({ ...filters, hubs })}
          renderTags={(value, getTagProps) =>
            value.map((o, i) => (
              <Chip label={<span style={{ textTransform: 'none' }}>{o}</span>} {...getTagProps({ index: i })} key={o} size="small" />
            ))
          }
          renderInput={(params) => <TextField {...params} label="Hub" placeholder="All hubs" />}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 3.5 }}>
        <Autocomplete
          multiple
          size="small"
          options={spokeOptions}
          value={filters.spokes}
          onChange={(_, spokes) => onChange({ ...filters, spokes })}
          renderTags={(value, getTagProps) =>
            value.map((o, i) => (
              <Chip label={<span style={{ textTransform: 'none' }}>{o}</span>} {...getTagProps({ index: i })} key={o} size="small" />
            ))
          }
          renderInput={(params) => <TextField {...params} label="Market" placeholder="All markets" />}
        />
      </Grid>
    </Grid>
  );
}
