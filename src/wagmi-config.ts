import { connectorsForWallets } from '@rainbow-me/rainbowkit';
import { injectedWallet, safeWallet, walletConnectWallet } from '@rainbow-me/rainbowkit/wallets';
import { createConfig, fallback, http } from 'wagmi';
import { mainnet, avalanche, base, arc as arcBase } from 'wagmi/chains';
import { defineChain } from 'viem';
import { CHAINS } from 'config/chains';
import { rpcUrlsFor, type RpcSettings } from 'hooks/useRpcSettings';
import { resolveWalletConnectProjectId } from 'config/runtime';

export const APP_NAME = 'Aave V4 Interface by cp0x';

/**
 * WalletConnect is optional: without a project id (runtime `config.js` or VITE_WALLETCONNECT_PROJECT_ID) only injected (EIP-6963)
 * and Safe wallets are offered, and the app makes no requests to WalletConnect/Reown infrastructure at all.
 */
export const WALLETCONNECT_PROJECT_ID: string | undefined = resolveWalletConnectProjectId();

/** Arc (chain 5042) ships without default RPCs in viem; use the bundled public endpoints. */
const arc = defineChain({
  ...arcBase,
  rpcUrls: { default: { http: [...CHAINS[5042].rpcs] } },
  blockExplorers: { default: { name: 'Arc Explorer', url: CHAINS[5042].explorer } },
  // canonical Multicall3 is deployed on Arc (verified on-chain) but missing from viem's chain definition
  contracts: { ...arcBase.contracts, multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } }
});

/** Builds the wagmi config; RPC order: user's custom (settings) → runtime config.js → bundled public defaults. */
export function makeWagmiConfig(settings: RpcSettings = {}) {
  const transport = (chainId: 1 | 43114 | 8453 | 5042) => fallback(rpcUrlsFor(chainId, settings).map((url) => http(url, { batch: true })));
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
