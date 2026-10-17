import { parseUnits } from 'viem';

/** Keeps only digits and one decimal separator; converts comma to dot. */
export const sanitizeAmountInput = (raw: string): string => {
  let s = raw.replace(/,/g, '.').replace(/[^0-9.]/g, '');
  const firstDot = s.indexOf('.');
  if (firstDot !== -1) s = s.slice(0, firstDot + 1) + s.slice(firstDot + 1).replace(/\./g, '');
  return s;
};

/** Parses a decimal string into asset units; null when empty/invalid. */
export const parseAmount = (input: string, decimals: number): bigint | null => {
  const s = sanitizeAmountInput(input);
  if (!s || s === '.') return null;
  const [int, frac = ''] = s.split('.');
  if (frac.length > decimals) return null;
  try {
    return parseUnits(`${int || '0'}.${frac}`.replace(/\.$/, ''), decimals);
  } catch {
    return null;
  }
};
