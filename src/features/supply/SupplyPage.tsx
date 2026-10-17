import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Box,
  Paper,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  Button
} from '@mui/material';
import { useSelectedChain } from 'hooks/useSelectedChain';
import { chainIdsFor } from 'config/chains';
import { useAllMarkets, type MarketRow } from 'hooks/useSpokeMarkets';
import { cmpBigint, useMarketFilters } from 'features/markets/useMarketFilters';
import MarketFilters from 'features/markets/MarketFilters';
import { AmountCell, AssetCell, CapacityCell, MarketCell, SortHeader } from 'features/markets/cells';
import { SupplyApy } from 'features/markets/ApyCell';

type SortKey = 'asset' | 'market' | 'supplyApy' | 'supplied' | 'capacity' | 'liquidity';

const sorters: Record<SortKey, (a: MarketRow, b: MarketRow) => number> = {
  asset: (a, b) => a.symbol.localeCompare(b.symbol),
  market: (a, b) => `${a.spokeName}${a.hubName}`.localeCompare(`${b.spokeName}${b.hubName}`),
  supplyApy: (a, b) => cmpBigint(a.supplyAprRay, b.supplyAprRay),
  supplied: (a, b) =>
    cmpBigint(
      a.totalSupplied * a.price * 10n ** BigInt(18 - a.reserve.decimals),
      b.totalSupplied * b.price * 10n ** BigInt(18 - b.reserve.decimals)
    ),
  capacity: (a, b) => cmpBigint(filled(a), filled(b)),
  liquidity: (a, b) =>
    cmpBigint(
      a.availableLiquidity * a.price * 10n ** BigInt(18 - a.reserve.decimals),
      b.availableLiquidity * b.price * 10n ** BigInt(18 - b.reserve.decimals)
    )
};
const filled = (r: MarketRow) => (r.line.addCap && r.line.addCap > 0n ? (r.totalSupplied * 10_000n) / r.line.addCap : 0n);

export default function SupplyPage() {
  const navigate = useNavigate();
  const [chain, setChain] = useSelectedChain();
  const all = useAllMarkets(chainIdsFor(chain));
  const { isLoading, errors, refetch } = all;
  // a zero supply cap means the asset is borrow-only on that market (e.g. stablecoins in Bluechip)
  const rows = all.rows.filter((r) => r.line.addCap !== 0n);
  const { filters, setFilters, hubOptions, spokeOptions, filtered, sortField, sortOrder, requestSort } = useMarketFilters<SortKey>(
    rows,
    'supplied',
    'desc',
    sorters
  );

  return (
    <Box sx={{ width: '100%' }}>
      <Typography variant="h3">Deposit</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Deposit assets to earn yield and enable borrowing from protocol markets.
      </Typography>
      <MarketFilters
        chain={chain}
        onChainChange={setChain}
        filters={filters}
        onChange={setFilters}
        hubOptions={hubOptions}
        spokeOptions={spokeOptions}
      />

      {errors.length > 0 && (
        <Alert
          severity="warning"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={refetch}>
              Retry
            </Button>
          }
        >
          Could not load {errors.map((e) => e.spoke.name).join(', ')} market{errors.length > 1 ? 's' : ''} from the RPC.{' '}
          {errors[0].error.message.slice(0, 160)}
        </Alert>
      )}

      <TableContainer component={Paper}>
        <Table sx={{ minWidth: 900 }} aria-label="deposit markets">
          <TableHead>
            <TableRow>
              <SortHeader field="asset" label="Asset" sortField={sortField} sortOrder={sortOrder} onSort={(f) => requestSort(f, 'asc')} />
              <SortHeader field="market" label="Market" sortField={sortField} sortOrder={sortOrder} onSort={(f) => requestSort(f, 'asc')} />
              <SortHeader field="supplyApy" label="APY" sortField={sortField} sortOrder={sortOrder} onSort={requestSort} align="right" />
              <SortHeader
                field="supplied"
                label="Total deposits"
                sortField={sortField}
                sortOrder={sortOrder}
                onSort={requestSort}
                align="right"
              />
              <SortHeader
                field="capacity"
                label="Capacity filled"
                sortField={sortField}
                sortOrder={sortOrder}
                onSort={requestSort}
                align="right"
                tooltip="Share of the market's deposit capacity already used"
              />
              <SortHeader
                field="liquidity"
                label="Available liquidity"
                sortField={sortField}
                sortOrder={sortOrder}
                onSort={requestSort}
                align="right"
                tooltip="Liquidity available in the hub right now"
              />
            </TableRow>
          </TableHead>
          <TableBody>
            {isLoading &&
              rows.length === 0 &&
              Array.from({ length: 6 }).map((_, i) => (
                <TableRow key={i}>
                  {Array.from({ length: 6 }).map((__, j) => (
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
                onClick={() => navigate(`/market/${row.chainId}/${row.spoke}/${row.reserve.reserveId}?action=supply`)}
              >
                <AssetCell row={row} />
                <MarketCell row={row} />
                <TableCell align="right">
                  <SupplyApy market={row} />
                </TableCell>
                <AmountCell amount={row.totalSupplied} row={row} />
                <CapacityCell used={row.totalSupplied} cap={row.line.addCap} />
                <AmountCell amount={row.hub.liquidity} row={row} />
              </TableRow>
            ))}
            {!isLoading && filtered.length === 0 && (
              <TableRow>
                <TableCell colSpan={6}>
                  <Typography color="text.secondary">No markets match the current filters.</Typography>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
        Showing {filtered.length} of {rows.length} reserves. Base rates are read on-chain; reward and underlying yields come from the Aave
        API when configured.
      </Typography>
    </Box>
  );
}
