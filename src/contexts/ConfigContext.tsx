import { createContext, ReactNode } from 'react';

// project imports
import defaultConfig, { ThemeMode } from 'config/theme';
import useLocalStorage from 'hooks/useLocalStorage';

// types
import { ConfigProps, CustomizationProps, FontFamily, PresetColor } from 'types/config';

const initialState: CustomizationProps = {
  ...defaultConfig,
  onChangeMode: () => {},
  onChangePresetColor: () => {},
  onChangeFontFamily: () => {},
  onChangeBorderRadius: () => {},
  onReset: () => {}
};

// ==============================|| CONFIG CONTEXT & PROVIDER ||============================== //

const ConfigContext = createContext(initialState);

type ConfigProviderProps = {
  children: ReactNode;
};

function ConfigProvider({ children }: ConfigProviderProps) {
  const [config, setConfig] = useLocalStorage<ConfigProps>('aave-v4-ui-config', { ...defaultConfig });

  const onChangeMode = (mode: ThemeMode) => setConfig({ ...config, mode });
  const onChangePresetColor = (presetColor: PresetColor) => setConfig({ ...config, presetColor });
  const onChangeFontFamily = (fontFamily: FontFamily) => setConfig({ ...config, fontFamily });
  const onChangeBorderRadius = (event: Event, newValue: number | number[]) => setConfig({ ...config, borderRadius: newValue as number });
  const onReset = () => setConfig({ ...defaultConfig });

  return (
    <ConfigContext
      value={{
        ...defaultConfig,
        ...config,
        onChangeMode,
        onChangePresetColor,
        onChangeFontFamily,
        onChangeBorderRadius,
        onReset
      }}
    >
      {children}
    </ConfigContext>
  );
}

export { ConfigProvider, ConfigContext };
