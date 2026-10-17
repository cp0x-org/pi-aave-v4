import { getChainInfo } from 'config/chains';

export const getChainName = (chainId: number): string => getChainInfo(chainId)?.name ?? `Chain ${chainId}`;
