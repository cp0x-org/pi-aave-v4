import { createRoot } from 'react-dom/client';
import { CssBaseline, Paper, Typography } from '@mui/material';
import { formatUnits } from 'viem';
import TxStepper from '../src/features/actions/TxStepper';
import fixture from '../tests/fixtures/1-main_spoke-26141819.json';

const original = ('0x' + '1'.repeat(64)) as `0x${string}`;
const hash = ('0x' + '2'.repeat(64)) as `0x${string}`;

// Use the actual market set and display amounts from the captured block.
// Exercise the widest combination of receipt and replacement statuses.
createRoot(document.querySelector('main')!).render(
  <>
    <CssBaseline />
    {fixture.markets.map((market, index) => {
      const amount = formatUnits(BigInt(market.totalSupplied), market.reserve.decimals);
      return (
        <Paper component="section" key={market.reserve.reserveId} sx={{ width: '100%', maxWidth: 420, p: 2, mx: 'auto' }}>
          <Typography>{market.symbol}</Typography>
          <TxStepper
            chainId={fixture.chainId}
            state={{
              summary: 'Supply ' + amount + ' ' + market.symbol,
              running: false,
              failed: false,
              finished: false,
              steps: [
                { step: { label: 'Approve ' + market.symbol }, status: 'done', hash: original },
                {
                  step: { label: 'Supply ' + market.symbol },
                  status: index % 3 === 0 ? 'done' : index % 2 ? 'unknown' : 'replaced',
                  originalHash: original,
                  hash,
                  volatile: true
                },
                ...(index % 3 === 0 ? [{ step: { label: 'Enable as collateral' }, status: 'skipped' as const }] : [])
              ]
            }}
          />
        </Paper>
      );
    })}
  </>
);
