import type { Address } from 'viem';

export interface ChainInfo {
  id: number;
  name: string;
  shortName: string;
  /** Default public RPC endpoints, tried in order (fallback transport). */
  rpcs: readonly string[];
  explorer: string;
  nativeSymbol: string;
  /** wrapped native token of the chain; undefined when the chain has no NativeTokenGateway deployment (e.g. Arc, gas in USDC) */
  wrappedNative?: Address;
  wrappedNativeSymbol?: string;
  /** ERC-20 interface of the chain's gas balance (Arc USDC): spending it spends gas money too; reserve in its units */
  gasToken?: { address: Address; reserve: bigint };
}

export const CHAINS = {
  1: {
    id: 1,
    name: 'Ethereum',
    shortName: 'eth',
    rpcs: ['https://ethereum-rpc.publicnode.com', 'https://eth.llamarpc.com', 'https://rpc.ankr.com/eth'],
    explorer: 'https://etherscan.io',
    nativeSymbol: 'ETH',
    wrappedNative: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
    wrappedNativeSymbol: 'WETH'
  },
  43114: {
    id: 43114,
    name: 'Avalanche',
    shortName: 'avax',
    rpcs: ['https://avalanche-c-chain-rpc.publicnode.com', 'https://api.avax.network/ext/bc/C/rpc'],
    explorer: 'https://snowtrace.io',
    nativeSymbol: 'AVAX',
    wrappedNative: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7',
    wrappedNativeSymbol: 'WAVAX'
  },
  8453: {
    id: 8453,
    name: 'Base',
    shortName: 'base',
    rpcs: ['https://base-rpc.publicnode.com', 'https://mainnet.base.org'],
    explorer: 'https://basescan.org',
    nativeSymbol: 'ETH',
    wrappedNative: '0x4200000000000000000000000000000000000006',
    wrappedNativeSymbol: 'WETH'
  },
  5042: {
    id: 5042,
    name: 'Arc',
    shortName: 'arc',
    // *.arc.io hosts are on common ad-block lists (EasyPrivacy) and get ERR_BLOCKED_BY_CLIENT in browsers with blockers,
    // so third-party public endpoints go first
    rpcs: ['https://arc-rpc.publicnode.com', 'https://arc.drpc.org', 'https://arc.gateway.tenderly.co', 'https://rpc.mainnet.arc.io'],
    explorer: 'https://www.arcexplorer.org',
    nativeSymbol: 'USDC',
    gasToken: { address: '0x3600000000000000000000000000000000000000', reserve: 100_000n }
  }
} as const satisfies Record<number, ChainInfo>;

export type SupportedChainId = keyof typeof CHAINS;

export const SUPPORTED_CHAIN_IDS = Object.keys(CHAINS).map(Number) as SupportedChainId[];

export const DEFAULT_CHAIN_ID: SupportedChainId = 1;

/** Network selection value: one chain or every configured chain. */
export type ChainSelection = SupportedChainId | 'all';
export const chainIdsFor = (sel: ChainSelection): SupportedChainId[] => (sel === 'all' ? SUPPORTED_CHAIN_IDS : [sel]);

export const isSupportedChainId = (chainId: number | undefined): chainId is SupportedChainId => chainId !== undefined && chainId in CHAINS;

export const getChainInfo = (chainId: number): ChainInfo | undefined => (isSupportedChainId(chainId) ? CHAINS[chainId] : undefined);

export const explorerTxUrl = (chainId: number, hash: string) => `${getChainInfo(chainId)?.explorer ?? ''}/tx/${hash}`;
export const explorerAddressUrl = (chainId: number, address: string) => `${getChainInfo(chainId)?.explorer ?? ''}/address/${address}`;
