import type { Address } from 'viem';
import * as AaveV4Ethereum from '@aave-dao/aave-address-book/AaveV4Ethereum';
import * as AaveV4Avalanche from '@aave-dao/aave-address-book/AaveV4Avalanche';
import * as AaveV4Base from '@aave-dao/aave-address-book/AaveV4Base';
import * as AaveV4Arc from '@aave-dao/aave-address-book/AaveV4Arc';
import { assetSymbol, hubName, spokeName } from './names';
import type { SupportedChainId } from './chains';

export interface SpokeConfig {
  /** Address-book key, e.g. MAIN_SPOKE */
  key: string;
  name: string;
  address: Address;
  oracle: Address;
}

export interface HubConfig {
  key: string;
  name: string;
  address: Address;
}

export interface AssetMeta {
  symbol: string;
  decimals: number;
}

export interface ChainDeployment {
  chainId: SupportedChainId;
  hubs: HubConfig[];
  spokes: SpokeConfig[];
  /** zero address when the chain has no native gateway */
  nativeTokenGateway: Address;
  signatureGateway: Address;
  /** underlying address (lowercase) → metadata */
  assets: Record<string, AssetMeta>;
}

type AddressBookModule = {
  CHAIN_ID: number;
  HUBS: Record<string, string>;
  SPOKES: Record<string, string>;
  POSITION_MANAGERS: Record<string, string>;
  ASSETS: Record<string, { UNDERLYING: string; decimals: number }>;
};

const EXCLUDED_SPOKE_KEYS = new Set(['TREASURY_SPOKE']);

function buildDeployment(mod: AddressBookModule): ChainDeployment {
  const hubs: HubConfig[] = Object.entries(mod.HUBS).map(([key, address]) => ({ key, name: hubName(key), address: address as Address }));

  const spokes: SpokeConfig[] = Object.entries(mod.SPOKES)
    .filter(([key]) => !key.endsWith('_ORACLE') && !EXCLUDED_SPOKE_KEYS.has(key))
    .map(([key, address]) => {
      const oracle = mod.SPOKES[`${key}_ORACLE`];
      if (!oracle) throw new Error(`Address book: missing oracle for spoke ${key} on chain ${mod.CHAIN_ID}`);
      return { key, name: spokeName(key), address: address as Address, oracle: oracle as Address };
    });

  const assets: Record<string, AssetMeta> = {};
  for (const [key, meta] of Object.entries(mod.ASSETS)) {
    assets[meta.UNDERLYING.toLowerCase()] = { symbol: assetSymbol(key), decimals: meta.decimals };
  }

  return {
    chainId: mod.CHAIN_ID as SupportedChainId,
    hubs,
    spokes,
    nativeTokenGateway: (mod.POSITION_MANAGERS.NATIVE_TOKEN_GATEWAY ?? '0x0000000000000000000000000000000000000000') as Address,
    signatureGateway: (mod.POSITION_MANAGERS.SIGNATURE_GATEWAY ?? '0x0000000000000000000000000000000000000000') as Address,
    assets
  };
}

export const DEPLOYMENTS: Record<SupportedChainId, ChainDeployment> = {
  1: buildDeployment(AaveV4Ethereum),
  43114: buildDeployment(AaveV4Avalanche),
  8453: buildDeployment(AaveV4Base),
  5042: buildDeployment(AaveV4Arc)
};

export const getDeployment = (chainId: number): ChainDeployment | undefined => DEPLOYMENTS[chainId as SupportedChainId];

export const getSpoke = (chainId: number, address: string): SpokeConfig | undefined =>
  getDeployment(chainId)?.spokes.find((s) => s.address.toLowerCase() === address.toLowerCase());

export const getHub = (chainId: number, address: string): HubConfig | undefined =>
  getDeployment(chainId)?.hubs.find((h) => h.address.toLowerCase() === address.toLowerCase());

export const getAssetMeta = (chainId: number, underlying: string): AssetMeta | undefined =>
  getDeployment(chainId)?.assets[underlying.toLowerCase()];
