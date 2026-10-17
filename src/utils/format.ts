import { formatUnits } from 'viem';
import { MAX_UINT256 } from 'protocol/math/units';

/** 0.0523 → "5.23%" */
export const formatPercent = (fraction: number, digits = 2): string =>
  fraction > 0 && fraction * 100 < 0.005 ? '<0.01%' : `${(fraction * 100).toFixed(digits)}%`;

/** BPS bigint → "80.00%" */
export const formatBps = (bps: bigint, digits = 2): string => `${(Number(bps) / 100).toFixed(digits)}%`;

/** Compact USD: 1234567 → "$1.23M" */
export function formatUsd(value: number, opts: { compact?: boolean; digits?: number } = {}): string {
  const { compact = true, digits = 2 } = opts;
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (compact && abs >= 1e9) return `$${(value / 1e9).toFixed(digits)}B`;
  if (compact && abs >= 1e6) return `$${(value / 1e6).toFixed(digits)}M`;
  if (compact && abs >= 1e3) return `$${(value / 1e3).toFixed(digits)}K`;
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** Token amount from bigint with adaptive precision. */
export function formatAmount(amount: bigint, decimals: number, opts: { compact?: boolean; maxDigits?: number } = {}): string {
  const { compact = true, maxDigits } = opts;
  const n = Number(formatUnits(amount, decimals));
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (compact && abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (compact && abs >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (compact && abs >= 1e4) return `${(n / 1e3).toFixed(2)}K`;
  const digits = maxDigits ?? (abs >= 100 ? 2 : abs >= 1 ? 4 : abs > 0 ? 6 : 2);
  return n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: digits });
}

/** Health factor WAD → "1.07" or "∞". */
export function formatHealthFactor(hfWad: bigint): string {
  if (hfWad >= MAX_UINT256 / 2n) return '∞';
  const n = Number(hfWad / 10n ** 14n) / 1e4;
  return n >= 100 ? '>100' : n.toFixed(2);
}

export const shortAddress = (address: string, chars = 4): string => `${address.slice(0, 2 + chars)}…${address.slice(-chars)}`;
