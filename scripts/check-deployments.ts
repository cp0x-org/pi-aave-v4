/**
 * Compares the Aave V4 deployments bundled from @aave-dao/aave-address-book with
 *  (1) the latest published address-book manifest (assets.aave.com) and
 *  (2) the public Aave V4 API (chains / spokes).
 * Prints warnings only; exit code 0 unless the network is unreachable for both sources.
 *
 * Usage: pnpm check:deployments
 */
import { historyDeployment } from './history/catalog';
import { DEPLOYMENTS } from '../src/config/deployments';

const MANIFEST_URL = 'https://assets.aave.com/address-book/releases/latest/manifest.json';
const API_URL = 'https://api.v4.aave.com/graphql';

const lower = (a: string) => a.toLowerCase();
const moduleName: Record<number, string> = { 1: 'AaveV4Ethereum', 43114: 'AaveV4Avalanche', 5042:'AaveV4Arc', 8453: 'AaveV4Base' };

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function checkManifest() {
  const manifest = await fetchJson<{ packageVersion: string; modules: { name: string; path: string; chainId: number }[] }>(MANIFEST_URL);
  console.log(`address-book manifest: ${manifest.packageVersion}`);
  const v4 = manifest.modules.filter((m) => m.name.startsWith('AaveV4'));
  for (const m of v4) {
    if (!moduleName[m.chainId]) {
      console.log(`  [info] manifest has ${m.name} (chain ${m.chainId}) which is not configured in this interface`);
    }
  }
  for (const [chainId, dep] of Object.entries(DEPLOYMENTS)) {
    const mod = v4.find((m) => m.name === moduleName[Number(chainId)]);
    if (!mod) {
      console.log(`  [warn] no manifest module for chain ${chainId}`);
      continue;
    }
    const json = await fetchJson<{ ALL_SPOKES: string[]; ALL_HUBS: string[]; TREASURY_SPOKE?: string }>(
      new URL(mod.path, MANIFEST_URL).toString()
    );
    const ours = new Set(dep.spokes.map((s) => lower(s.address)));
    const theirs = new Set(json.ALL_SPOKES.map(lower).filter((a) => a !== lower(json.TREASURY_SPOKE ?? '')));
    for (const a of theirs) if (!ours.has(a)) console.log(`  [warn] chain ${chainId}: spoke ${a} is in latest manifest but not in bundled package — update @aave-dao/aave-address-book`);
    for (const a of ours) if (!theirs.has(a)) console.log(`  [warn] chain ${chainId}: spoke ${a} is bundled but missing from latest manifest`);
    const ourHubs = new Set(dep.hubs.map((h) => lower(h.address)));
    for (const a of json.ALL_HUBS.map(lower)) if (!ourHubs.has(a)) console.log(`  [warn] chain ${chainId}: hub ${a} missing from bundled package`);
    console.log(`  chain ${chainId}: ${dep.spokes.length} spokes, ${dep.hubs.length} hubs — manifest ${theirs.size} spokes, ${json.ALL_HUBS.length} hubs`);
  }
}

async function checkApi() {
  const chainIds = Object.keys(DEPLOYMENTS).map(Number);
  const body = JSON.stringify({
    query: `query($ids:[ChainId!]) {
      chains(request:{query:{filter:ALL}}) { chainId name nativeGateway signatureGateway }
      spokes(request:{query:{chainIds:$ids}}) { name address chain { chainId } }
      hubs(request:{query:{chainIds:$ids}}) { name address chain { chainId } }
    }`,
    variables: { ids: chainIds }
  });
  const res = await fetchJson<{
    data?: {
      chains: { chainId: number; name: string; nativeGateway: string; signatureGateway: string }[];
      spokes: { name: string; address: string; chain: { chainId: number } }[];
      hubs: { name: string; address: string; chain: { chainId: number } }[];
    };
    errors?: { message: string }[];
  }>(API_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  if (res.errors?.length) {
    throw Error('API coverage check failed');
  }
  const data = res.data!;
  for (const c of data.chains) {
    const dep = DEPLOYMENTS[c.chainId as keyof typeof DEPLOYMENTS];
    if (!dep) {
      console.log(`  [info] API lists chain ${c.chainId} (${c.name}) which is not configured`);
      continue;
    }
    if (lower(c.nativeGateway) !== lower(dep.nativeTokenGateway)) console.log(`  [warn] chain ${c.chainId}: nativeGateway differs (api ${c.nativeGateway}, ours ${dep.nativeTokenGateway})`);
    if (lower(c.signatureGateway) !== lower(dep.signatureGateway)) console.log(`  [warn] chain ${c.chainId}: signatureGateway differs`);
  }
  for (const s of data.spokes) {
    const dep = DEPLOYMENTS[s.chain.chainId as keyof typeof DEPLOYMENTS];
    const ours = dep?.spokes.find((x) => lower(x.address) === lower(s.address));
    if (!ours) console.log(`  [warn] chain ${s.chain.chainId}: API spoke "${s.name}" ${s.address} is not configured`);
    else if (ours.name !== s.name) console.log(`  [info] chain ${s.chain.chainId}: name differs — ours "${ours.name}", API "${s.name}"`);
  }
  for (const h of data.hubs) {
    const dep = DEPLOYMENTS[h.chain.chainId as keyof typeof DEPLOYMENTS];
    const ours = dep?.hubs.find((x) => lower(x.address) === lower(h.address));
    if (!ours) console.log(`  [warn] chain ${h.chain.chainId}: API hub "${h.name}" ${h.address} is not configured`);
    else if (ours.name !== h.name) console.log(`  [warn] chain ${h.chain.chainId}: hub name differs — ours "${ours.name}", API "${h.name}" (update src/config/names.ts)`);
  }
  for(const id of chainIds){
    const d=historyDeployment(id);
    for(const kind of ['spokes','hubs'] as const){
      const deployed=new Set(data[kind].filter(x=>x.chain.chainId===id).map(x=>lower(x.address)));
      const local=new Set(d[kind].map(x=>lower(x.address)));
      if(local.size!==deployed.size||[...local].some(a=>!deployed.has(a)))throw Error('History coverage mismatch on '+id+' for '+kind);
      console.log('  history '+id+' '+kind+': '+local.size+' matched');
    }
  }
  console.log(`  API: ${data.spokes.length} spokes, ${data.hubs.length} hubs across ${chainIds.join(',')}`);
}

async function main() {
  let failures = 0;
  for (const [label, fn] of [
    ['manifest', checkManifest],
    ['api', checkApi]
  ] as const) {
    try {
      console.log(`== ${label}`);
      await fn();
    } catch (e) {
      failures++;
      console.log(`  [error] ${label}: ${(e as Error).message}`);
    }
  }
  process.exitCode=failures>0?1:0;
}

main();
