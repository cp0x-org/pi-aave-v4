import { createRoot } from 'react-dom/client';

// project imports
import App from 'App';
import { ConfigProvider } from 'contexts/ConfigContext';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Buffer } from 'buffer';
import RainbowKitThemeProvider from 'components/RainbowKitThemeProvider';
import WagmiRoot from 'app/WagmiRoot';

// style + assets
import 'assets/scss/style.scss';

// fonts (bundled, no external CDN)
import '@fontsource/roboto/400.css';
import '@fontsource/roboto/500.css';
import '@fontsource/roboto/300.css';
import '@fontsource/roboto/700.css';

import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';

import '@fontsource/poppins/400.css';
import '@fontsource/poppins/500.css';
import '@fontsource/poppins/600.css';
import '@fontsource/poppins/700.css';

globalThis.Buffer = Buffer;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1
    }
  }
});

// ==============================|| REACT DOM RENDER ||============================== //

const container = document.getElementById('root');
const root = createRoot(container!);
root.render(
  <ConfigProvider>
    <QueryClientProvider client={queryClient}>
      <WagmiRoot>
        <RainbowKitThemeProvider>
          <App />
        </RainbowKitThemeProvider>
      </WagmiRoot>
    </QueryClientProvider>
  </ConfigProvider>
);
