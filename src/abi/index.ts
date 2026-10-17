import { erc20Abi, parseAbi } from 'viem';
import { ISpokeV4_ABI } from '@aave-dao/aave-address-book/abis/ISpokeV4';
import { IHubV4_ABI } from '@aave-dao/aave-address-book/abis/IHubV4';
import { IAaveOracleV4_ABI } from '@aave-dao/aave-address-book/abis/IAaveOracleV4';
import { INativeTokenGateway_ABI } from '@aave-dao/aave-address-book/abis/INativeTokenGateway';
import { ISignatureGateway_ABI } from '@aave-dao/aave-address-book/abis/ISignatureGateway';

export const spokeAbi = ISpokeV4_ABI;
export const hubAbi = IHubV4_ABI;
export const oracleAbi = IAaveOracleV4_ABI;
export const nativeTokenGatewayAbi = INativeTokenGateway_ABI;
export const signatureGatewayAbi = ISignatureGateway_ABI;

export { erc20Abi };

/** EIP-2612 permit helpers (subset; tokens may or may not implement them). */
export const erc20PermitAbi = parseAbi([
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
  'function nonces(address owner) view returns (uint256)',
  'function version() view returns (string)',
  'function name() view returns (string)'
]);

/** Optimal-usage interest rate strategy of the Hub (AssetInterestRateStrategy). All values in BPS. */
export const irStrategyAbi = parseAbi([
  'function getInterestRateData(uint256 assetId) view returns ((uint16 optimalUsageRatio, uint32 baseDrawnRate, uint32 rateGrowthBeforeOptimal, uint32 rateGrowthAfterOptimal))',
  'function getMaxDrawnRate(uint256 assetId) view returns (uint256)'
]);
