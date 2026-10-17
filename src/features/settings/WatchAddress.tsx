import { useState } from 'react';
import { Box, Button, IconButton, Popover, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { IconEye, IconEyeOff } from '@tabler/icons-react';
import { isAddress } from 'viem';
import { useAccount } from 'wagmi';
import { useWatchAddress } from 'hooks/useWatchAddress';
import { shortAddress } from 'utils/format';

/** Header control: watch any address (read-only) when no wallet is connected. */
export default function WatchAddress() {
  const { isConnected } = useAccount();
  const [watch, setWatch] = useWatchAddress();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [draft, setDraft] = useState('');
  if (isConnected) return null;
  const valid = draft === '' || isAddress(draft);

  return (
    <>
      <Tooltip title={watch ? `Watching ${shortAddress(watch)}` : 'Watch an address (read-only)'} arrow>
        <Button
          variant="outlined"
          size="small"
          onClick={(e) => {
            setDraft(watch ?? '');
            setAnchor(e.currentTarget);
          }}
          startIcon={watch ? <IconEye size={18} /> : <IconEyeOff size={18} />}
          sx={{ mr: 1.5, textTransform: 'none', display: { xs: 'none', sm: 'inline-flex' } }}
        >
          {watch ? shortAddress(watch) : 'Watch address'}
        </Button>
      </Tooltip>
      <IconButton
        size="small"
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{ display: { xs: 'inline-flex', sm: 'none' }, mr: 1 }}
        aria-label="watch address"
      >
        <IconEye size={20} />
      </IconButton>
      <Popover
        open={!!anchor}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <Box sx={{ p: 2, width: 360 }}>
          <Typography variant="h5" sx={{ mb: 1 }}>
            Watch an address
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Browse positions of any address without connecting a wallet. Stored only in this browser.
          </Typography>
          <TextField
            fullWidth
            size="small"
            sx={{ mt: 1.5 }}
            placeholder="0x…"
            value={draft}
            error={!valid}
            helperText={!valid ? 'Not a valid EVM address' : ' '}
            onChange={(e) => setDraft(e.target.value.trim())}
            slotProps={{ htmlInput: { spellCheck: false, autoCapitalize: 'off' } }}
          />
          <Stack direction="row" spacing={1} justifyContent="flex-end">
            <Button
              size="small"
              onClick={() => {
                setWatch(undefined);
                setAnchor(null);
              }}
            >
              Clear
            </Button>
            <Button
              size="small"
              variant="contained"
              disabled={!valid || draft === ''}
              onClick={() => {
                setWatch(draft);
                setAnchor(null);
              }}
            >
              Watch
            </Button>
          </Stack>
        </Box>
      </Popover>
    </>
  );
}
