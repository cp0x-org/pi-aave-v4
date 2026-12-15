import { useNavigate } from 'react-router-dom';
import { Box, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { TokenIcon } from 'components/TokenIcon';
import { assetDisplay } from 'config/names';
import type { SpokeMarket } from 'protocol/types';
import { formatBps } from 'utils/format';
import { BorrowApy } from 'features/markets/ApyCell';

interface Props {
  title: string;
  description: string;
  markets: SpokeMarket[];
  valueHeader: string;
  value: (m: SpokeMarket) => React.ReactNode;
  action: 'supply' | 'borrow';
}

function AssetTable({ title, description, markets, valueHeader, value, action }: Props) {
  const navigate = useNavigate();
  if (markets.length === 0) return null;
  return (
    <Paper sx={{ p: 3, mb: 3 }}>
      <Typography variant="h4">{title}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {description}
      </Typography>
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Asset</TableCell>
              <TableCell align="right">{valueHeader}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {markets.map((m) => {
              const d = assetDisplay(m.chainId, m.reserve.underlying, m.symbol);
              return (
                <TableRow
                  key={m.reserve.reserveId.toString()}
                  hover
                  sx={{ cursor: 'pointer' }}
                  onClick={() => navigate(`/market/${m.chainId}/${m.spoke}/${m.reserve.reserveId}?action=${action}`)}
                >
                  <TableCell>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <TokenIcon symbol={d.symbol} size={26} />
                      <Box>
                        <Typography variant="body2">{d.name}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {d.symbol}
                        </Typography>
                      </Box>
                    </Box>
                  </TableCell>
                  <TableCell align="right">{value(m)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
    </Paper>
  );
}

/** "Supported collateral" — assets that back a loan of `market` on this market (shown when the reserve is borrowable). */
export function SupportedCollateral({
  market,
  spokeMarkets,
  symbol
}: {
  market: SpokeMarket;
  spokeMarkets: SpokeMarket[];
  symbol: string;
}) {
  if (!market.config.borrowable) return null;
  return (
    <AssetTable
      title="Supported collateral"
      description={`Assets that can be used as collateral to borrow ${symbol} from this market.`}
      markets={spokeMarkets
        .filter((m) => m.dynamic.collateralFactor > 0n && m.canSupply)
        .sort((a, b) =>
          a.dynamic.collateralFactor > b.dynamic.collateralFactor ? -1 : a.dynamic.collateralFactor < b.dynamic.collateralFactor ? 1 : 0
        )}
      valueHeader="Collateral factor"
      value={(m) => formatBps(m.dynamic.collateralFactor)}
      action="supply"
    />
  );
}

/** "Assets you can borrow" — borrowable reserves of the market (shown when the reserve can be deposited). */
export function BorrowableAssets({ market, spokeMarkets, symbol }: { market: SpokeMarket; spokeMarkets: SpokeMarket[]; symbol: string }) {
  if (!market.canSupply) return null;
  return (
    <AssetTable
      title="Assets you can borrow"
      description={`What assets can be borrowed with ${symbol} as collateral.`}
      markets={spokeMarkets
        .filter((m) => m.config.borrowable)
        .sort((a, b) =>
          assetDisplay(a.chainId, a.reserve.underlying, a.symbol).name.localeCompare(
            assetDisplay(b.chainId, b.reserve.underlying, b.symbol).name
          )
        )}
      valueHeader="Base APY"
      value={(m) => <BorrowApy market={m} />}
      action="borrow"
    />
  );
}
