import { connectorsForWallets } from '@rainbow-me/rainbowkit';
import { injectedWallet, safeWallet, walletConnectWallet } from '@rainbow-me/rainbowkit/wallets';
import { createConfig, fallback } from 'wagmi';
import { historyChains, rpcTransport } from 'config/rpcChains';
const [mainnet, avalanche, base, arc] = historyChains;
import { rpcUrlsFor, type RpcSettings } from 'hooks/useRpcSettings';
import { resolveWalletConnectProjectId } from 'config/runtime';

export const APP_NAME = 'Aave V4 Interface by cp0x';

/**
 * WalletConnect is optional: without a project id (runtime `config.js` or VITE_WALLETCONNECT_PROJECT_ID) only injected (EIP-6963)
 * and Safe wallets are offered, and the app makes no requests to WalletConnect/Reown infrastructure at all.
 */
export const WALLETCONNECT_PROJECT_ID: string | undefined = resolveWalletConnectProjectId();

/** Builds the wagmi config; RPC order: user's custom (settings) → runtime config.js → bundled public defaults. */
export function makeWagmiConfig(settings: RpcSettings = {}) {
  const transport = (chainId: 1 | 43114 | 8453 | 5042) => fallback(rpcUrlsFor(chainId, settings).map(rpcTransport));
  const connectors = connectorsForWallets(
    [
      {
        groupName: 'Wallets',
        wallets: [injectedWallet, safeWallet, ...(WALLETCONNECT_PROJECT_ID ? [walletConnectWallet] : [])]
      }
    ],
    { appName: APP_NAME, projectId: WALLETCONNECT_PROJECT_ID ?? 'disabled' }
  );
  return createConfig({
    chains: [mainnet, avalanche, base, arc],
    connectors,
    multiInjectedProviderDiscovery: true,
    transports: {
      [mainnet.id]: transport(1),
      [avalanche.id]: transport(43114),
      [base.id]: transport(8453),
      [arc.id]: transport(5042)
    },
    ssr: false
  });
}
