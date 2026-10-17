import { describe, expect, it } from 'vitest';
import { isAddress } from 'viem';
import { DEPLOYMENTS, getAssetMeta, getSpoke } from '../src/config/deployments';
import { CHAINS, getChainInfo } from '../src/config/chains';

describe('deployments config', () => {
  it('covers every supported chain', () => {
    expect(Object.keys(DEPLOYMENTS).map(Number).sort()).toEqual(Object.keys(CHAINS).map(Number).sort());
  });

  for (const [chainId, dep] of Object.entries(DEPLOYMENTS)) {
    describe(`chain ${chainId}`, () => {
      it('has hubs and spokes with valid, unique addresses', () => {
        expect(dep.hubs.length).toBeGreaterThan(0);
        expect(dep.spokes.length).toBeGreaterThan(0);
        const all = [...dep.hubs.map((h) => h.address), ...dep.spokes.flatMap((s) => [s.address, s.oracle])];
        for (const a of all) expect(isAddress(a)).toBe(true);
        expect(new Set(all.map((a) => a.toLowerCase())).size).toBe(all.length);
      });

      it('excludes treasury spoke and has a name for each spoke/hub', () => {
        expect(dep.spokes.some((s) => s.key === 'TREASURY_SPOKE')).toBe(false);
        for (const s of dep.spokes) expect(s.name).not.toMatch(/_/);
        for (const h of dep.hubs) expect(h.name).not.toMatch(/_/);
      });

      it('has gateways and the wrapped native asset', () => {
        expect(isAddress(dep.nativeTokenGateway)).toBe(true);
        expect(isAddress(dep.signatureGateway)).toBe(true);
        // The wrapped native token is only listed on some deployments (e.g. Base V4 lists equities + USDC only)
        const wrapped = getChainInfo(Number(chainId))?.wrappedNative;
        const meta = wrapped ? getAssetMeta(Number(chainId), wrapped) : undefined;
        if (meta) expect(meta.decimals).toBe(18);
      });
    });
  }

  it('resolves spokes case-insensitively', () => {
    const main = DEPLOYMENTS[1].spokes.find((s) => s.key === 'MAIN_SPOKE')!;
    expect(getSpoke(1, main.address.toLowerCase())?.name).toBe('Main');
  });
});
