import { Typography, type TypographyProps, useTheme } from '@mui/material';
import { formatHealthFactor } from 'utils/format';
import { MAX_UINT256, WAD } from 'protocol/math/units';

export const hfColor = (hf: bigint, palette: { success: { main: string }; warning: { dark: string }; error: { main: string } }) =>
  hf >= MAX_UINT256 / 2n || hf >= 2n * WAD ? palette.success.main : hf >= (WAD * 11n) / 10n ? palette.warning.dark : palette.error.main;

/** Health factor value colored by risk: ≥2 green, 1.1–2 amber, <1.1 red; ∞ when no debt. */
export default function HealthFactor({ value, ...props }: { value: bigint } & TypographyProps) {
  const theme = useTheme();
  return (
    <Typography component="span" sx={{ color: hfColor(value, theme.palette), fontWeight: 600 }} {...props}>
      {formatHealthFactor(value)}
    </Typography>
  );
}
