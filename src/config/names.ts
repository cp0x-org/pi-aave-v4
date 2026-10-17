/**
 * Human-readable names for Aave V4 address-book keys.
 * Spoke/hub names are not stored on-chain; the address book key is the canonical source.
 * Display names follow the public Aave V4 API `spokes.name` (checked via scripts/check-deployments.ts).
 */

const SPOKE_NAMES: Record<string, string> = {
  MAIN_SPOKE: 'Main',
  BLUECHIP_SPOKE: 'Bluechip',
  ETHENA_CORRELATED_SPOKE: 'Ethena Correlated',
  ETHENA_ECOSYSTEM_SPOKE: 'Ethena Ecosystem',
  ETHERFI_ESPOKE: 'Etherfi',
  FOREX_SPOKE: 'Forex',
  GOLD_SPOKE: 'Gold',
  KELP_ESPOKE: 'Kelp',
  LIDO_ESPOKE: 'Lido',
  LOMBARD_BTC_SPOKE: 'Lombard',
  PAXG_GOLD_SPOKE: 'PAXG Gold',
  USDG_MAPLE_ESPOKE: 'Maple SyrupUSDG',
  USDG_PENDLE_SPOKE: 'USDG Pendle',
  USDC_MAPLE_ESPOKE: 'Maple SyrupUSDC',
  AVAX_CORRELATED_SPOKE: 'AVAX Correlated',
  MAG7_SPOKE: 'Coinbase Stocks'
};

const HUB_NAMES: Record<string, string> = {
  CORE_HUB: 'Core',
  PLUS_HUB: 'Plus',
  PRIME_HUB: 'Prime',
  GLOBAL_DOLLAR_HUB: 'Global Dollar',
  EQUITIES_HUB: 'Coinbase Stocks'
};

/** Address-book asset keys that differ from the market symbol (keys with dots, e.g. BTC.b, are already symbols). */
const ASSET_SYMBOLS: Record<string, string> = {};

const titleCase = (key: string, stripSuffix: RegExp) =>
  key
    .replace(stripSuffix, '')
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

export const spokeName = (key: string): string => SPOKE_NAMES[key] ?? titleCase(key, /_E?SPOKE$/);

export const hubName = (key: string): string => HUB_NAMES[key] ?? titleCase(key, /_HUB$/);

export const assetSymbol = (key: string): string => ASSET_SYMBOLS[key] ?? key.replace(/_/g, '-');

import { TOKEN_NAMES } from './tokenNames';
import { getChainInfo } from './chains';

export interface AssetDisplay {
  /** symbol shown in the UI (wrapped native is shown as the native coin, as on pro.aave.com) */
  symbol: string;
  name: string;
  /** on-chain ERC-20 symbol of the reserve underlying */
  tokenSymbol: string;
  isWrappedNative: boolean;
}

/** Display name/symbol for a reserve underlying. */
export function assetDisplay(chainId: number, underlying: string, tokenSymbol: string): AssetDisplay {
  const key = `${chainId}:${underlying.toLowerCase()}`;
  const chain = getChainInfo(chainId);
  const isWrappedNative = !!chain?.wrappedNative && chain.wrappedNative.toLowerCase() === underlying.toLowerCase();
  if (isWrappedNative && chain) {
    return { symbol: chain.nativeSymbol, name: chain.nativeSymbol === 'ETH' ? 'Ether' : 'Avalanche', tokenSymbol, isWrappedNative };
  }
  return { symbol: tokenSymbol, name: TOKEN_NAMES[key] ?? tokenSymbol, tokenSymbol, isWrappedNative };
}
