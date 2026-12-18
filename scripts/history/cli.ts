import { createPublicClient, http, type Chain } from 'viem';
import { historyChains } from '../../src/config/rpcChains';
import { isAbsolute } from 'node:path';
import { HistoryStore } from './store';
import { sync } from './indexer';
import { historyServer } from './service';

function numberSetting(key: string, initial: number, max: number) {
  const raw = process.env[key] ?? String(initial);
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n <= 0 || n > max) throw Error('Invalid ' + key);
  return n;
}

async function main() {
  const mode = process.argv[2];
  const file = process.env.HISTORY_DB;
  if (!file || !isAbsolute(file) || !['serve', 'sync'].includes(mode))
    throw Error('Provide an absolute HISTORY_DB and select serve or sync');
  process.umask(0o077);
  const stop = new AbortController();
  for (const s of ['SIGTERM', 'SIGINT']) process.once(s, () => stop.abort());
  const db = new HistoryStore(file, mode === 'serve');
  try {
    if (mode === 'serve') {
      const server = historyServer(db);
      const port = numberSetting('HISTORY_PORT', 4372, 65535);
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.once('close', resolve);
        stop.signal.addEventListener('abort', () => server.close());
        server.listen(port, '127.0.0.1', () => console.log('History reader listening on loopback', port));
      });
      return;
    }
    db.quota(numberSetting('HISTORY_MIB', 4096, 1048576));
    const configured = historyChains.filter((c) => process.env['HISTORY_RPC_' + c.id]);
    if (!configured.length) throw Error('No configured archive RPC');
    const chunk = numberSetting('HISTORY_BLOCKS', 2000, 50000);
    const buckets = numberSetting('HISTORY_BUCKETS', 24, 10000);
    for (const chain of configured) {
      if (stop.signal.aborted) return;
      const url = process.env['HISTORY_RPC_' + chain.id]!;
      try {
        const client = createPublicClient({ chain: chain as Chain, transport: http(url, { retryCount: 0, batch: { batchSize: 30 } }) });
        await sync(client, db, chain.id, chunk, stop.signal, buckets);
      } catch (error) {
        if (stop.signal.aborted) return;
        // RPC errors may contain endpoint credentials.
        console.error('History update failed for network', chain.id, error instanceof Error ? error.name : 'Error');
        process.exitCode = 1;
      }
    }
  } finally {
    db.close();
  }
}

main().catch((e) => {
  console.error('History service stopped', e instanceof Error ? e.message : 'unknown error');
  process.exitCode = 1;
});
