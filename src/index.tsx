import { createRoot } from 'react-dom/client';

// project imports
import App from 'App';
import { ConfigProvider } from 'contexts/ConfigContext';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Buffer } from 'buffer';
import RainbowKitThemeProvider from 'components/RainbowKitThemeProvider';
import WagmiRoot from 'app/WagmiRoot';

import '@rainbow-me/rainbowkit/styles.css';
import '@cp0x/pi-ui/style.css';
import './index.css';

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
