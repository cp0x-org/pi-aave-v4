import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAINS } from '../src/config/chains';

/** Simulates public/config.js setting window._env_ before the bundle loads. */
const load = async (env: unknown) => {
  vi.resetModules();
  vi.stubGlobal('window', { _env_: env });
  const runtime = await import('../src/config/runtime');
  const rpc = await import('../src/hooks/useRpcSettings');
  return { ...runtime, ...rpc };
};

describe('runtime config (public/config.js)', () => {
  beforeEach(() => vi.unstubAllGlobals());

  it('falls back to bundled defaults when config.js is empty', async () => {
    const m = await load({ WALLETCONNECT_PROJECT_ID: '', AAVE_API_URL: '', RPC_URLS: { 1: '', 8453: '' } });
    expect(m.rpcUrlsFor(8453, {})).toEqual([...CHAINS[8453].rpcs]);
    expect(m.resolveWalletConnectProjectId()).toBeUndefined();
  });

  it('puts operator RPCs before bundled ones, user custom RPC first of all', async () => {
    const m = await load({ RPC_URLS: { 8453: ['https://base.example/key', 'https://mainnet.base.org'], 1: ' https://eth.example/key ' } });
    expect(m.rpcUrlsFor(8453, {})).toEqual(['https://base.example/key', 'https://mainnet.base.org', 'https://base-rpc.publicnode.com']);
    expect(m.rpcUrlsFor(1, {})[0]).toBe('https://eth.example/key');
    expect(m.rpcUrlsFor(8453, { 8453: 'http://127.0.0.1:8545' })[0]).toBe('http://127.0.0.1:8545');
    expect(m.rpcUrlsFor(43114, {})).toEqual([...CHAINS[43114].rpcs]);
  });

  it('resolves WalletConnect id and API url, null disables the API', async () => {
    const m = await load({ WALLETCONNECT_PROJECT_ID: ' abc123 ', AAVE_API_URL: 'https://proxy.example/graphql' });
    expect(m.resolveWalletConnectProjectId()).toBe('abc123');
    expect(m.resolveApiUrl()).toBe('https://proxy.example/graphql');
    expect((await load({ AAVE_API_URL: null })).resolveApiUrl()).toBeUndefined();
  });

  it('works without window (SSR/node) and without window._env_', async () => {
    vi.resetModules();
    vi.stubGlobal('window', undefined);
    const m = await import('../src/config/runtime');
    expect(m.runtimeRpcUrls(1)).toEqual([]);
    const n = await load({});
    expect(n.rpcUrlsFor(5042, {})).toEqual([...CHAINS[5042].rpcs]);
  });
});
