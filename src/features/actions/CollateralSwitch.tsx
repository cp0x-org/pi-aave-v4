import { useState } from 'react';
import { Dialog, DialogContent, DialogTitle, Switch, Tooltip } from '@mui/material';
import type { Address } from 'viem';
import { useAccount } from 'wagmi';
import type { SpokeMarket, UserReserve } from 'protocol/types';
import { buildTxPlan } from 'protocol/writes';
import { simulate } from 'protocol/math/simulate';
import { WAD } from 'protocol/math/units';
import type { SpokeUserData } from 'hooks/useUserPositions';
import { getDeployment } from 'config/deployments';
import { formatBps } from 'utils/format';
import { dispatchError } from 'utils/snackbar';
import TxStepper from './TxStepper';
import { useTxRunner } from './useTxRunner';

interface Props {
  chainId: number;
  entry: SpokeUserData;
  market: SpokeMarket;
  userReserve: UserReserve;
  user: Address;
  size?: 'small' | 'medium';
}

/** Collateral on/off toggle that sends setUsingAsCollateral; disabled when the change would break the HF. */
export default function CollateralSwitch({ chainId, entry, market, userReserve, user, size = 'small' }: Props) {
  const { address, chainId: walletChainId, isConnected } = useAccount();
  const runner = useTxRunner(chainId, user, market.spoke);
  const [open, setOpen] = useState(false);
  const canCollateral = market.dynamic.collateralFactor > 0n;
  const owner = isConnected && address?.toLowerCase() === user.toLowerCase() && walletChainId === chainId;
  const enable = !userReserve.usingAsCollateral;
  const sim = simulate(entry.markets, entry.positions, { type: 'collateral', reserveId: market.reserve.reserveId, enable });
  const wouldBreak = !enable && sim.after.totalDebtValueRay > 0n && sim.after.healthFactor < WAD;

  const title = !canCollateral
    ? 'Cannot be used as collateral on this market'
    : !owner
      ? `Collateral factor ${formatBps(userReserve.userDynamic.collateralFactor)} · connect the owning wallet on this network to change`
      : wouldBreak
        ? 'Disabling would drop the health factor below 1'
        : `Collateral factor ${formatBps(userReserve.userDynamic.collateralFactor)} · click to ${enable ? 'enable' : 'disable'}`;

  const toggle = async () => {
    if (!owner || wouldBreak || !canCollateral) return;
    const plan = buildTxPlan({
      kind: 'collateral',
      market,
      user,
      amount: 0n,
      enable,
      nativeTokenGateway: getDeployment(chainId)!.nativeTokenGateway
    });
    setOpen(true);
    const ok = await runner.run(plan);
    if (!ok) dispatchError('Collateral update failed');
    setTimeout(() => setOpen(false), ok ? 800 : 2500);
  };

  return (
    <>
      <Tooltip title={title} arrow>
        <span onClick={(e) => e.stopPropagation()}>
          <Switch
            size={size}
            checked={userReserve.usingAsCollateral}
            disabled={!canCollateral || !owner || wouldBreak || runner.state.running}
            onChange={toggle}
          />
        </span>
      </Tooltip>
      <Dialog open={open} onClose={() => !runner.state.running && setOpen(false)} onClick={(e) => e.stopPropagation()}>
        <DialogTitle>
          {enable ? 'Enable' : 'Disable'} {market.symbol} as collateral
        </DialogTitle>
        <DialogContent>
          <TxStepper state={runner.state} chainId={chainId} />
        </DialogContent>
      </Dialog>
    </>
  );
}
