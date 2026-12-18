import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { zeroAddress } from 'viem';
import HealthFactorPreview from 'features/actions/HealthFactorPreview';
import { computeAccount } from 'protocol/math/account';
import { RAY, WAD } from 'protocol/math/units';
import { useDisplayApy } from 'features/markets/ApyCell';
import { useReserveExtras } from 'api/hooks';
import type { SpokeMarket } from 'protocol/types';

it('distinguishes a risky recovery action from a blocked withdrawal or borrow', () => {
  const before = { ...computeAccount([]), totalDebtValueRay: RAY, healthFactor: WAD / 2n };
  const render = (floor?: bigint, hf = (9n * WAD) / 10n) =>
    renderToStaticMarkup(createElement(HealthFactorPreview, { before, after: { ...before, healthFactor: hf }, minimum: floor }));
  expect(render()).not.toMatch(/revert|cannot proceed/i);
  expect(render()).toMatch(/liquidat/i);
  expect(render((WAD * 101n) / 100n, (WAD * 1005n) / 1000n)).toMatch(/1\.01/);
  expect(render((WAD * 101n) / 100n, (WAD * 101n) / 100n)).not.toMatch(/cannot proceed/i);
});

it('drops stale rewards from both rates and campaigns on a refetch error', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const queryKey = ['api', 'reserveExtras', 1];
  const market = {
    chainId: 1,
    spoke: zeroAddress,
    reserve: { reserveId: 7n },
    borrowAprRay: RAY / 10n,
    supplyAprRay: RAY / 20n
  } as unknown as SpokeMarket;
  const payload = { [zeroAddress + ':7']: { underlyingApy: 0.03, supplyRewards: [{ apy: 0.02 }], borrowRewards: [{ apy: 0.01 }] } };
  client.setQueryData(queryKey, payload);
  let rates: ReturnType<typeof useDisplayApy> | undefined;
  let haveCampaigns = false;
  function Probe() {
    rates = useDisplayApy(market);
    haveCampaigns = !!useReserveExtras(1).data;
    return null;
  }
  const read = () => {
    renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Probe)));
    return rates!;
  };
  expect(read().supply).toBeGreaterThan(read().supplyBase);
  await expect(
    client.fetchQuery({
      queryKey,
      queryFn: async () => {
        throw Error('offline');
      }
    })
  ).rejects.toThrow();
  expect(client.getQueryData(queryKey)).toEqual(payload);
  const view = read();
  expect(view.baseOnly).toBe(true);
  expect(view.supply).toBe(view.supplyBase);
  expect(view.borrow).toBe(view.borrowBase);
  expect(haveCampaigns).toBe(false);
  client.clear();
});
