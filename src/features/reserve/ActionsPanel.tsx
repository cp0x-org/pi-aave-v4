import { useEffect, useMemo, useState } from 'react';
import { Box, Paper, Tab, Tabs, Typography } from '@mui/material';
import ActionForm from 'features/actions/ActionForm';
import CollateralSwitch from 'features/actions/CollateralSwitch';
import type { SpokeConfig } from 'config/deployments';
import type { SupportedChainId } from 'config/chains';
import { useSpokeUser } from 'hooks/useUserPositions';
import { useViewAddress } from 'hooks/useWatchAddress';
import type { SpokeMarket } from 'protocol/types';
import type { SimAction } from 'protocol/math/simulate';

type Kind = 'supply' | 'withdraw' | 'borrow' | 'repay';
const LABELS: Record<Kind, string> = { supply: 'Deposit', withdraw: 'Withdraw', borrow: 'Borrow', repay: 'Repay' };

interface Props {
  chainId: SupportedChainId;
  spoke: SpokeConfig;
  market: SpokeMarket;
  initialAction: string | null;
  onPendingChange: (a: SimAction | undefined) => void;
}

/** Action tabs, limited to what the reserve allows: deposit/withdraw when suppliable, borrow/repay when borrowable. */
export default function ActionsPanel({ chainId, spoke, market, initialAction, onPendingChange }: Props) {
  const { address } = useViewAddress();
  const { entry } = useSpokeUser(chainId, spoke, address);
  const kinds = useMemo<Kind[]>(() => {
    const k: Kind[] = [];
    if (market.canSupply) k.push('supply', 'withdraw');
    if (market.config.borrowable) k.push('borrow', 'repay');
    return k;
  }, [market.canSupply, market.config.borrowable]);
  const pick = (a: string | null): Kind => (kinds.includes(a as Kind) ? (a as Kind) : kinds[0]);
  const [locked, setLocked] = useState(false);
  const [kind, setKind] = useState<Kind>(pick(initialAction));
  useEffect(() => {
    setKind(pick(initialAction));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialAction, kinds]);
  const userReserve = entry?.positions.reserves.find((r) => r.reserveId === market.reserve.reserveId);

  if (kinds.length === 0) {
    return (
      <Paper sx={{ mb: 3, p: 3 }}>
        <Typography variant="body2" color="text.secondary">
          This reserve is currently not open for deposits or borrows.
        </Typography>
      </Paper>
    );
  }

  return (
    <Paper sx={{ mb: 3 }}>
      <Box sx={{ px: 1.5, pt: 1.5 }}>
        <Tabs
          value={kinds.indexOf(kind)}
          onChange={(_, i) => !locked && setKind(kinds[i])}
          variant="fullWidth"
          sx={{
            '& .MuiTabs-list': { flexWrap: 'wrap' },
            '& .MuiTab-root': { flexBasis: 'auto', minWidth: 0, px: 1, textTransform: 'none', fontSize: 'var(--t-small-size)' }
          }}
        >
          {kinds.map((k) => (
            <Tab key={k} label={LABELS[k]} disabled={locked && k !== kind} />
          ))}
        </Tabs>
      </Box>
      <Box sx={{ p: { xs: 2, sm: 3 } }}>
        <ActionForm
          key={[chainId, spoke.address, market.reserve.reserveId, kind, address].join(':')}
          onLockChange={setLocked}
          chainId={chainId}
          spoke={spoke}
          market={market}
          kind={kind}
          entry={entry}
          onPendingChange={onPendingChange}
        />
        {market.canSupply && market.dynamic.collateralFactor > 0n && entry && userReserve && address && userReserve.supplied > 0n && (
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mt: 2, px: 0.5 }}>
            <Box>
              <Typography variant="body2" fontWeight={600}>
                Use as collateral
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Applies to your deposited balance on this market
              </Typography>
            </Box>
            <CollateralSwitch
              locked={locked}
              chainId={chainId}
              entry={entry}
              market={market}
              userReserve={userReserve}
              user={address}
              size="medium"
            />
          </Box>
        )}
      </Box>
    </Paper>
  );
}
