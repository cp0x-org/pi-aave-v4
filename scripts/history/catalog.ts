import { getAddress, type Address } from 'viem';
import { getDeployment, type ChainDeployment } from '../../src/config/deployments';

// Additional read-only deployments verified against the Hub registry. Keep them independent of wallet targets.
const extra: [number, string, Address][] = [
  [1, 'RLUSD Yield', '0x9EbF0C19BF7dFE859820Cc09E846114b53814e52'],
  [1, 'OUSD Yield', '0xbb97b61Ad6747D337E5805F2d159d275BB1f0828'],
  [1, 'Bluechip (Sentora)', '0xA37e7cdC557f3C7f745FB3F337b6439979662c46'],
  [1, 'Gold Correlated', '0x115aF1C2db26cD8ECa3f29055E4E424AF4edF616'],
  [43114, 'Ethena Ecosystem', '0xaf22446124e566e54845f65b722E4dCbf12b650A']
];
export type HistoryDeployment = Omit<ChainDeployment, 'spokes'> & { spokes: { address: Address; name: string }[] };
export function historyDeployment(id: number): HistoryDeployment {
  const base = getDeployment(id);
  if (!base) throw Error('Unsupported network');
  const spokes = new Map(base.spokes.map((s) => [s.address.toLowerCase(), { name: s.name, address: s.address }]));
  for (const [chain, name, address] of extra)
    if (chain === id && !spokes.has(address.toLowerCase())) spokes.set(address.toLowerCase(), { address: getAddress(address), name });
  const hubs = [...base.hubs];
  const sentora = getAddress('0xD138FcB0E8C52fDbB2Ac4573FA4d8925cf11e9c2');
  if (id === 1 && !hubs.some((h) => getAddress(h.address) === sentora))
    hubs.push({ name: 'Sentora', address: sentora, key: 'SENTORA_HUB' });
  return { ...base, spokes: [...spokes.values()], hubs };
}
