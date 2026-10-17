import { ReactNode, useMemo } from 'react';
import { WagmiProvider } from 'wagmi';
import { useQueryClient } from '@tanstack/react-query';
import { makeWagmiConfig } from '../wagmi-config';
import { useRpcSettings } from 'hooks/useRpcSettings';

/** Re-creates the wagmi config whenever the user changes RPC endpoints (no page reload needed). */
export default function WagmiRoot({ children }: { children: ReactNode }) {
  const { settings } = useRpcSettings();
  const key = JSON.stringify(settings);
  const queryClient = useQueryClient();
  const config = useMemo(() => {
    queryClient.removeQueries({ queryKey: ['markets'] });
    queryClient.removeQueries({ queryKey: ['user'] });
    return makeWagmiConfig(settings);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return (
    <WagmiProvider key={key} reconnectOnMount config={config}>
      {children}
    </WagmiProvider>
  );
}
