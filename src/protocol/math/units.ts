/**
 * Fixed-point helpers mirroring aave-v4 WadRayMath / PercentageMath (rounding directions preserved).
 */
export const WAD_DECIMALS = 18n;
export const WAD = 10n ** 18n;
export const RAY = 10n ** 27n;
export const HALF_RAY = RAY / 2n;
export const BPS = 10_000n;
export const SECONDS_PER_YEAR = 365n * 24n * 60n * 60n;
export const ORACLE_DECIMALS = 8;
/** 1 USD expressed in "Value" units used by the Spoke (amount × price8 × 10^(18-decimals)) */
export const VALUE_ONE_USD = 10n ** 26n;
export const MAX_UINT256 = (1n << 256n) - 1n;
/** uint40 max — Hub.MAX_ALLOWED_SPOKE_CAP, meaning "no cap" */
export const MAX_ALLOWED_SPOKE_CAP = (1n << 40n) - 1n;

const ceilDiv = (a: bigint, b: bigint) => (a === 0n ? 0n : (a - 1n) / b + 1n);

export const rayMulDown = (a: bigint, b: bigint) => (a * b) / RAY;
export const rayMulUp = (a: bigint, b: bigint) => ceilDiv(a * b, RAY);
export const rayDivDown = (a: bigint, b: bigint) => (a * RAY) / b;
export const rayDivUp = (a: bigint, b: bigint) => ceilDiv(a * RAY, b);
export const wadMulDown = (a: bigint, b: bigint) => (a * b) / WAD;
export const wadDivDown = (a: bigint, b: bigint) => (a * WAD) / b;
export const percentMulDown = (v: bigint, p: bigint) => (v * p) / BPS;
export const percentMulUp = (v: bigint, p: bigint) => ceilDiv(v * p, BPS);
export const percentDivDown = (v: bigint, p: bigint) => (v * BPS) / p;
export const bpsToWad = (a: bigint) => a * (WAD / BPS);
export const bpsToRay = (a: bigint) => a * (RAY / BPS);
export const fromRayUp = (a: bigint) => ceilDiv(a, RAY);
export const fromRayDown = (a: bigint) => a / RAY;
export const toRay = (a: bigint) => a * RAY;
export const divUp = (a: bigint, b: bigint) => ceilDiv(a, b);
export const mulDivFloor = (a: bigint, b: bigint, d: bigint) => (a * b) / d;

export const min = (...xs: bigint[]) => xs.reduce((m, x) => (x < m ? x : m));
export const max = (...xs: bigint[]) => xs.reduce((m, x) => (x > m ? x : m));
export const clamp0 = (x: bigint) => (x < 0n ? 0n : x);

/** SpokeUtils.toValue: amount × price × 10^(18 − decimals). 1e26 Value = 1 USD (price has 8 decimals). */
export const toValue = (amount: bigint, decimals: number, price: bigint): bigint =>
  amount * price * 10n ** (WAD_DECIMALS - BigInt(decimals));

/** Inverse of toValue (floor): Value → asset units for a given price/decimals. */
export const fromValue = (value: bigint, decimals: number, price: bigint): bigint =>
  price === 0n ? 0n : value / (price * 10n ** (WAD_DECIMALS - BigInt(decimals)));

/** Value → USD as a JS number (display only). */
export const valueToUsd = (value: bigint): number => Number(value / 10n ** 18n) / 1e8;

/** asset amount → USD number using an 8-decimal price (display only). */
export const amountToUsd = (amount: bigint, decimals: number, price: bigint): number => valueToUsd(toValue(amount, decimals, price));

/** RAY ratio → JS number (e.g. 0.0523). */
export const rayToNumber = (ray: bigint): number => Number(ray / 10n ** 9n) / 1e18;

/** WAD → JS number. */
export const wadToNumber = (wad: bigint): number => Number(wad / 10n ** 6n) / 1e12;

/** BPS → fraction number (e.g. 8000n → 0.8). */
export const bpsToNumber = (bps: bigint): number => Number(bps) / 1e4;

/** Scale a whole-token cap (uint40 in the Hub) to asset units; MAX_ALLOWED_SPOKE_CAP → null (no cap). */
export const capToUnits = (cap: bigint, decimals: number): bigint | null =>
  cap >= MAX_ALLOWED_SPOKE_CAP ? null : cap * 10n ** BigInt(decimals);
