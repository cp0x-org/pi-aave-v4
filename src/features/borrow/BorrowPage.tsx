import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Paper,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography
} from '@mui/material';
import { useSelectedChain } from 'hooks/useSelectedChain';
import { chainIdsFor } from 'config/chains';
import { useAllMarkets, type MarketRow } from 'hooks/useSpokeMarkets';
import { cmpBigint, useMarketFilters } from 'features/markets/useMarketFilters';
import MarketFilters from 'features/markets/MarketFilters';
import { AmountCell, AssetCell, MarketCell, SortHeader } from 'features/markets/cells';
import { BorrowApy } from 'features/markets/ApyCell';

type SortKey = 'asset' | 'market' | 'borrowApy' | 'borrowed' | 'liquidity';

const usd = (amount: bigint, r: MarketRow) => amount * r.price * 10n ** BigInt(18 - r.reserve.decimals);

const sorters: Record<SortKey, (a: MarketRow, b: MarketRow) => number> = {
  asset: (a, b) => a.symbol.localeCompare(b.symbol),
  market: (a, b) => `${a.spokeName}${a.hubName}`.localeCompare(`${b.spokeName}${b.hubName}`),
  borrowApy: (a, b) => cmpBigint(a.borrowAprRay, b.borrowAprRay),
  borrowed: (a, b) => cmpBigint(usd(a.totalDrawn + a.totalPremium, a), usd(b.totalDrawn + b.totalPremium, b)),
  liquidity: (a, b) => cmpBigint(usd(a.availableLiquidity, a), usd(b.availableLiquidity, b))
};

export default function BorrowPage() {
  const navigate = useNavigate();
  const [chain, setChain] = useSelectedChain();
  const all = useAllMarkets(chainIdsFor(chain));
  const rows = all.rows.filter((r) => r.config.borrowable);
  const { filters, setFilters, hubOptions, spokeOptions, filtered, sortField, sortOrder, requestSort } = useMarketFilters<SortKey>(
    rows,
    'borrowed',
    'desc',
    sorters
  );

  return (
    <Box sx={{ width: '100%' }}>
      <Typography variant="h3">Borrow</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Borrow assets against your deposited collateral from protocol markets.
      </Typography>
      <MarketFilters
        chain={chain}
        onChainChange={setChain}
        filters={filters}
        onChange={setFilters}
        hubOptions={hubOptions}
        spokeOptions={spokeOptions}
      />

      {all.errors.length > 0 && (
        <Alert
          severity="warning"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={all.refetch}>
              Retry
            </Button>
          }
        >
          Could not load {all.errors.map((e) => e.spoke.name).join(', ')} market{all.errors.length > 1 ? 's' : ''} from the RPC.{' '}
          {all.errors[0].error.message.slice(0, 160)}
        </Alert>
      )}

      <TableContainer component={Paper}>
        <Table sx={{ minWidth: 900 }} aria-label="borrow markets">
          <TableHead>
            <TableRow>
              <SortHeader field="asset" label="Asset" sortField={sortField} sortOrder={sortOrder} onSort={(f) => requestSort(f, 'asc')} />
              <SortHeader field="market" label="Market" sortField={sortField} sortOrder={sortOrder} onSort={(f) => requestSort(f, 'asc')} />
              <SortHeader
                field="borrowApy"
                label="Base APY"
                sortField={sortField}
                sortOrder={sortOrder}
                onSort={requestSort}
                align="right"
                tooltip="Base rate of the hub asset. Your rate = base × (1 + your risk premium), which depends on your collateral mix"
              />
              <SortHeader
                field="borrowed"
                label="Total borrows"
                sortField={sortField}
                sortOrder={sortOrder}
                onSort={requestSort}
                align="right"
              />
              <SortHeader
                field="liquidity"
                label="Liquidity"
                sortField={sortField}
                sortOrder={sortOrder}
                onSort={requestSort}
                align="right"
                tooltip="Hub liquidity available to this market right now (bounded by the borrow cap)"
              />
            </TableRow>
          </TableHead>
          <TableBody>
            {all.isLoading &&
              rows.length === 0 &&
              Array.from({ length: 6 }).map((_, i) => (
                <TableRow key={i}>
                  {Array.from({ length: 5 }).map((__, j) => (
                    <TableCell key={j}>
                      <Skeleton />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            {filtered.map((row) => (
              <TableRow
                key={`${row.spoke}-${row.reserve.reserveId}`}
                hover
                sx={{ cursor: 'pointer' }}
                onClick={() => navigate(`/market/${row.chainId}/${row.spoke}/${row.reserve.reserveId}?action=borrow`)}
              >
                <AssetCell row={row} />
                <MarketCell row={row} />
                <TableCell align="right">
                  <BorrowApy market={row} />
                </TableCell>
                <AmountCell amount={row.totalDrawn + row.totalPremium} row={row} />
                <AmountCell amount={row.availableLiquidity} row={row} />
              </TableRow>
            ))}
            {!all.isLoading && filtered.length === 0 && (
              <TableRow>
                <TableCell colSpan={5}>
                  <Typography color="text.secondary">No borrowable markets match the current filters.</Typography>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
        Showing {filtered.length} of {rows.length} borrowable reserves.
      </Typography>
    </Box>
  );
}
