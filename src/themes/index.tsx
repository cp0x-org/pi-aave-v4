import type { ReactNode } from 'react';
import { createPiTheme } from '@cp0x/pi-ui/mui';
import { StyledEngineProvider, ThemeProvider } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';

const theme = createPiTheme({ direction: 'ltr' });

interface Props {
  children: ReactNode;
}

export default function ThemeCustomization({ children }: Props) {
  return (
    <StyledEngineProvider injectFirst>
      <ThemeProvider theme={theme}>
        <CssBaseline enableColorScheme />
        {children}
      </ThemeProvider>
    </StyledEngineProvider>
  );
}
