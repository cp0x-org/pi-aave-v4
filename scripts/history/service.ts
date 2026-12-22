import { createServer } from 'node:http';
import { isAddress } from 'viem';
import { SUPPORTED_CHAIN_IDS, isSupportedChainId } from '../../src/config/chains';
import { historyDeployment } from './catalog';
import { windows, type Query } from '../../src/api/history';
import type { HistoryStore } from './store';

const names = new Map(
  SUPPORTED_CHAIN_IDS.flatMap((id) => historyDeployment(id).spokes.map((s) => [id + ':' + s.address.toLowerCase(), s.name] as const))
);
function chain(id: unknown): boolean {
  return typeof id === 'number' && isSupportedChainId(id);
}
const addr = (s: unknown) => typeof s === 'string' && isAddress(s, { strict: false });
export function parseRequest(value: unknown): Query {
  if (!value || typeof value !== 'object') throw Error('Expected a query');
  const q = value as Query;
  if (q.kind === 'activity') {
    if (
      addr(q.user) &&
      Array.isArray(q.chains) &&
      q.chains.length > 0 &&
      q.chains.every(chain) &&
      new Set(q.chains).size === q.chains.length &&
      (q.cursor === undefined || (typeof q.cursor === 'string' && /^\d{1,5}$/.test(q.cursor)))
    )
      return q;
  } else if (chain(q.chainId)) {
    const timed = 'window' in q && typeof q.window === 'string' && Object.hasOwn(windows, q.window);
    if (
      (q.kind === 'holders' || (q.kind === 'apy' && timed)) &&
      addr(q.spoke) &&
      typeof q.reserve === 'string' &&
      /^(0|[1-9]\d{0,9})$/.test(q.reserve)
    )
      return q;
    if ((q.kind === 'hubActivity' || (q.kind === 'hubHistory' && timed)) && addr(q.hub)) return q;
  }
  throw Error('Invalid history query');
}

export function historyServer(db: HistoryStore) {
  return createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    const error = (status: number, message: string) => {
      res.statusCode = status;
      res.end(JSON.stringify({ error: message }));
    };
    if (req.method !== 'POST' || req.url !== '/aave-history/v1') return error(404, 'Unknown route');
    if (!req.headers['content-type']?.startsWith('application/json')) return error(415, 'JSON required');
    let q: Query;
    try {
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 2048) return error(413, 'Request too large');
        chunks.push(chunk);
      }
      q = parseRequest(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    } catch {
      return error(400, 'Invalid query');
    }
    try {
      res.end(JSON.stringify(db.answer(q, names)));
    } catch {
      error(503, 'Verified history unavailable');
    }
  });
}
