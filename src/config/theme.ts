// types
import { ConfigProps } from 'types/config';

export const DASHBOARD_PATH = '/dashboard';

export enum MenuOrientation {
  VERTICAL = 'vertical',
  HORIZONTAL = 'horizontal'
}

export enum ThemeMode {
  LIGHT = 'light',
  DARK = 'dark'
}

const config: ConfigProps = {
  menuOrientation: MenuOrientation.HORIZONTAL,
  miniDrawer: false,
  fontFamily: `'Roboto', sans-serif`,
  borderRadius: 8,
  outlinedFilled: true,
  mode: ThemeMode.DARK,
  presetColor: 'cp0x',
  container: false
};

export default config;
