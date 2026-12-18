/**
 * Protocol-level types mirroring the Aave V4 contracts (ISpoke / IHub / IAaveOracle).
 * All amounts are bigint in the smallest units documented per field.
 * Units: RAY = 1e27, WAD = 1e18, BPS = 1e4, oracle prices have 8 decimals, Value: 1e26 = 1 USD.
 */
import type { Address } from 'viem';

export interface Reserve {
  reserveId: bigint;
  underlying: Address;
  hub: Address;
  assetId: bigint;
  decimals: number;
  /** collateral risk, BPS — drives the user risk premium */
  collateralRisk: bigint;
  /** current dynamic config key of the reserve (snapshotted into user positions on risk-increasing actions) */
  dynamicConfigKey: number;
}

export interface ReserveConfig {
  collateralRisk: bigint;
  paused: boolean;
  frozen: boolean;
  borrowable: boolean;
  receiveSharesEnabled: boolean;
}

export interface DynamicReserveConfig {
  /** BPS */
  collateralFactor: bigint;
  /** BPS, >= 10000 */
  maxLiquidationBonus: bigint;
  /** BPS */
  liquidationFee: bigint;
}

export interface InterestRateData {
  /** all BPS */
  optimalUsageRatio: bigint;
  baseDrawnRate: bigint;
  rateGrowthBeforeOptimal: bigint;
  rateGrowthAfterOptimal: bigint;
}

export interface HubAssetState {
  /** RAY, per year, linear accrual */
  drawnRate: bigint;
  /** RAY */
  drawnIndex: bigint;
  liquidity: bigint;
  swept: bigint;
  /** total assets added to the hub for this asset (supply side) */
  totalAdded: bigint;
  /** drawn shares of the hub asset */
  drawnShares: bigint;
  /** premium shares of the hub asset */
  premiumShares: bigint;
  /** total owed = drawn + premium, asset units */
  totalDrawn: bigint;
  totalPremium: bigint;
  /** BPS */
  liquidityFee: bigint;
  irStrategy: Address;
  irData: InterestRateData | null;
}

export interface SpokeLine {
  /** cap in asset units (already scaled by decimals); null = no cap */
  addCap: bigint | null;
  drawCap: bigint | null;
  addedAssets: bigint;
  drawn: bigint;
  premium: bigint;
  active: boolean;
  halted: boolean;
}

export interface LiquidationConfig {
  /** WAD */
  targetHealthFactor: bigint;
  /** WAD */
  healthFactorForMaxBonus: bigint;
  /** BPS */
  liquidationBonusFactor: bigint;
}

export interface SpokeMarket {
  chainId: number;
  spoke: Address;
  liquidation: LiquidationConfig;
  reserve: Reserve;
  config: ReserveConfig;
  dynamic: DynamicReserveConfig;
  hub: HubAssetState;
  line: SpokeLine;
  /** oracle price, 8 decimals (USD) */
  price: bigint;
  /** on-chain ERC-20 symbol */
  symbol: string;
  /** suppliable on this spoke (supply cap > 0) */
  canSupply: boolean;
  /** reserve totals on this spoke */
  totalSupplied: bigint;
  totalDrawn: bigint;
  totalPremium: bigint;
  // ---- derived (see protocol/math) ----
  /** RAY */
  utilizationRay: bigint;
  /** RAY per year */
  borrowAprRay: bigint;
  supplyAprRay: bigint;
  /** liquidity available to borrow from this spoke now (asset units) */
  availableLiquidity: bigint;
  /** remaining caps in asset units; null = unlimited */
  supplyCapRemaining: bigint | null;
  borrowCapRemaining: bigint | null;
}

export interface UserPositionRaw {
  drawnShares: bigint;
  premiumShares: bigint;
  premiumOffsetRay: bigint;
  suppliedShares: bigint;
  dynamicConfigKey: number;
}

export interface UserReserve {
  reserveId: bigint;
  position: UserPositionRaw;
  /** asset units, as returned by getUserSuppliedAssets (display) */
  supplied: bigint;
  /** asset units via hub.previewRemoveByShares — what the Spoke uses as collateral value base */
  collateralAssets: bigint;
  drawnDebt: bigint;
  /** On-chain premium component, rounded up separately from principal. */
  premiumDebt?: bigint;
  /** Pool shares for an active deposit at the position block. */
  hubAddedShares?: bigint;
  /** asset units × RAY */
  premiumDebtRay: bigint;
  usingAsCollateral: boolean;
  borrowing: boolean;
  /** dynamic config snapshotted for the user (by position.dynamicConfigKey) */
  userDynamic: DynamicReserveConfig;
  /** wallet state (zero when watching an address without balances fetched) */
  walletBalance: bigint;
  /** allowance granted to the Spoke */
  allowance: bigint;
  allowanceUnavailable?: boolean;
}

export interface UserAccount {
  /** WAD; maxUint256 when no debt */
  healthFactor: bigint;
  /** BPS */
  riskPremium: bigint;
  /** WAD */
  avgCollateralFactor: bigint;
  /** Value units (1e26 = 1 USD) */
  totalCollateralValue: bigint;
  /** Value × RAY */
  totalDebtValueRay: bigint;
  activeCollateralCount: bigint;
  borrowCount: bigint;
}

export interface UserSpokePositions {
  chainId: number;
  spoke: Address;
  user: Address;
  account: UserAccount;
  reserves: UserReserve[];
  /** NativeTokenGateway approved as position manager for this user on this spoke */
  gatewayApproved: boolean;
}

/** viem multicall result item (allowFailure: true) */
export type CallResult<T = unknown> = { status: 'success'; result: T } | { status: 'failure'; error: Error };
