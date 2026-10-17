import { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  TextField,
  Tooltip,
  Typography
} from '@mui/material';
import { IconSettings } from '@tabler/icons-react';
import { createPublicClient, http } from 'viem';
import { ChainIcon } from 'components/ChainIcon';
import { CHAINS, type SupportedChainId } from 'config/chains';
import { defaultRpcUrlsFor, useRpcSettings } from 'hooks/useRpcSettings';

type TestResult = { ok: true; ms: number; block: bigint } | { ok: false; error: string };

async function testRpc(url: string, chainId: number): Promise<TestResult> {
  const started = performance.now();
  try {
    const client = createPublicClient({ transport: http(url, { timeout: 8000 }) });
    const id = await client.getChainId();
    if (id !== chainId) return { ok: false, error: `Endpoint serves chain ${id}, expected ${chainId}` };
    const block = await client.getBlockNumber();
    return { ok: true, ms: Math.round(performance.now() - started), block };
  } catch (e) {
    const msg = (e as Error).message.split('\n')[0].slice(0, 160);
    const blocked = /Failed to fetch|NetworkError|Load failed|fetch failed/i.test(msg);
    return {
      ok: false,
      error: blocked
        ? `${msg} — the browser could not reach the endpoint. A privacy/ad-block extension may block this host (ERR_BLOCKED_BY_CLIENT), or it does not allow browser (CORS) requests.`
        : msg
    };
  }
}

/** Header gear icon → per-network custom RPC endpoint (stored locally; applied without reload). */
export default function RpcSettingsDialog() {
  const { settings, setCustom, reset } = useRpcSettings();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Partial<Record<SupportedChainId, string>>>({});
  const [results, setResults] = useState<Partial<Record<SupportedChainId, TestResult | 'testing'>>>({});

  const onOpen = () => {
    setDraft({ ...settings });
    setResults({});
    setOpen(true);
  };
  const save = () => {
    (Object.keys(CHAINS).map(Number) as SupportedChainId[]).forEach((id) => setCustom(id, draft[id]));
    setOpen(false);
  };

  return (
    <>
      <Tooltip title="RPC settings" arrow>
        <IconButton size="small" onClick={onOpen} sx={{ mr: 1 }} aria-label="RPC settings">
          <IconSettings size={20} />
        </IconButton>
      </Tooltip>
      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>RPC endpoints</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            All data is read from, and transactions are sent through, these endpoints. A custom URL is tried first, then the defaults of
            this instance as fallback. Stored only in this browser. Use <code>http://127.0.0.1:8545</code> for a local fork.
          </Typography>
          <Stack spacing={2.5}>
            {Object.values(CHAINS).map((c) => {
              const id = c.id as SupportedChainId;
              const r = results[id];
              return (
                <Box key={c.id}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
                    <ChainIcon chainId={c.id} size={18} showName />
                  </Box>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                    Defaults: {defaultRpcUrlsFor(id).join(', ')}
                  </Typography>
                  <Box sx={{ display: 'flex', gap: 1 }}>
                    <TextField
                      size="small"
                      fullWidth
                      placeholder="Custom RPC URL (optional)"
                      value={draft[id] ?? ''}
                      onChange={(e) => setDraft({ ...draft, [id]: e.target.value })}
                      slotProps={{ htmlInput: { spellCheck: false } }}
                    />
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={!draft[id] || r === 'testing'}
                      onClick={async () => {
                        setResults((s) => ({ ...s, [id]: 'testing' }));
                        const res = await testRpc(draft[id]!, c.id);
                        setResults((s) => ({ ...s, [id]: res }));
                      }}
                    >
                      Test
                    </Button>
                  </Box>
                  {r && r !== 'testing' && (
                    <Alert severity={r.ok ? 'success' : 'error'} sx={{ mt: 1, py: 0 }}>
                      {r.ok ? `OK — block ${r.block.toString()} in ${r.ms} ms` : r.error}
                    </Alert>
                  )}
                </Box>
              );
            })}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              reset();
              setDraft({});
              setResults({});
            }}
          >
            Reset to defaults
          </Button>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={save}>
            Save
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
