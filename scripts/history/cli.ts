import { createPublicClient, http, type Chain } from 'viem';
import { historyChains } from '../../src/config/rpcChains';
import { isAbsolute } from 'node:path';
import { HistoryStore } from './store';
import { sync } from './indexer';
import { historyServer } from './service';

class InvalidSetting extends Error {}

function numberSetting(key: string, initial: number, max: number) {
  const raw = process.env[key] ?? String(initial);
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n <= 0 || n > max) throw new InvalidSetting('Invalid ' + key);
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
    const buckets = numberSetting('HISTORY_BUCKETS', 24, 10000);
    for (const chain of configured) {
      if (stop.signal.aborted) return;
      const url = process.env['HISTORY_RPC_' + chain.id]!;
      const logsUrl = process.env['HISTORY_LOGS_RPC_' + chain.id]?.trim();
      const fallback = chain.id === 43114 && !logsUrl ? 100 : 2000;
      const override = 'HISTORY_BLOCKS_' + chain.id;
      const key = process.env[override] === undefined ? 'HISTORY_BLOCKS' : override;
      try {
        const chunk = numberSetting(key, fallback, 50000);
        const client = createPublicClient({
          chain: chain as Chain,
          transport: http(url, { retryCount: 0, timeout: 30000, batch: { batchSize: 30 } })
        });
        const logs = logsUrl
          ? createPublicClient({ chain: chain as Chain, transport: http(logsUrl, { retryCount: 0, timeout: 30000 }) })
          : client;
        await sync(client, db, chain.id, chunk, stop.signal, buckets, logs);
      } catch (error) {
        if (stop.signal.aborted) return;
        // RPC errors may contain endpoint credentials.
        const reason = error instanceof InvalidSetting ? error.message : error instanceof Error ? error.name : 'Error';
        console.error('History update failed for network', chain.id, reason);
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
