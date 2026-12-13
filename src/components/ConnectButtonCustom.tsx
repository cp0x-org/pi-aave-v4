import type { ComponentProps } from 'react';
import { ConnectButton } from '@rainbow-me/rainbowkit';

interface ConnectButtonCustomProps {
  showBalance?: boolean;
  chainStatus?: 'full' | 'icon' | 'name' | 'none';
  accountStatus?: ComponentProps<typeof ConnectButton>['accountStatus'];
  label?: string;
}

const ConnectButtonCustom = ({
  showBalance = false,
  chainStatus = 'icon',
  accountStatus,
  label = 'Connect Wallet'
}: ConnectButtonCustomProps) => (
  <ConnectButton chainStatus={chainStatus} showBalance={showBalance} accountStatus={accountStatus} label={label} />
);

export default ConnectButtonCustom;
