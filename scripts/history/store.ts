import { DatabaseSync } from 'node:sqlite';
import type { Delta } from './accounting';
import type { Query } from '../../src/api/history';
import { maxAgeMs, validateSection, windows } from '../../src/api/history';

export type EventRow = {
  chainId: number;
  spoke: string;
  hub: string;
  reserve: string;
  owner: string;
  block: number;
  hash: string;
  idx: number;
  time: number;
  type: string;
  symbol: string;
  amount: string;
  changes: Delta[];
};
type Range = { chainId: number; first: number; last: number; hash: string; time: number; events: EventRow[] };
type Tip = { first: number; last: number; hash: string; time: number };
export class HistoryStore {
  private db: DatabaseSync;
  constructor(path: string, readonly = false) {
    this.db = new DatabaseSync(path, { readOnly: readonly });
    this.db.exec('PRAGMA busy_timeout=5000');
    // Version 1 starts with the full listing log. Earlier experimental stores lack listing coverage.
    const version = this.db.prepare('PRAGMA user_version').get()?.user_version;
    const populated = !!this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' LIMIT 1").get();
    if (version !== 1 && (readonly || version !== 0 || populated)) {
      this.db.close();
      throw Error('Incompatible history schema. Rebuild the index in a separate database.');
    }
    if (readonly) return;
    this.db.exec(`
  PRAGMA journal_mode=WAL;
  PRAGMA synchronous=FULL;
  BEGIN IMMEDIATE;
  CREATE TABLE IF NOT EXISTS ranges(chain INTEGER, first INTEGER,last INTEGER,hash TEXT,time INTEGER,PRIMARY KEY(chain,last));
  CREATE TABLE IF NOT EXISTS events(chain INTEGER,block INTEGER,hash TEXT,idx INTEGER,time INTEGER,spoke TEXT,hub TEXT,reserve TEXT,owner TEXT,type TEXT,symbol TEXT,amount TEXT, PRIMARY KEY(chain,hash,idx));
  CREATE INDEX IF NOT EXISTS listing_reserve ON events(chain,spoke,reserve,time) WHERE type='AddReserve';
  CREATE INDEX IF NOT EXISTS listing_hub ON events(chain,hub,time) WHERE type='AddReserve';
  CREATE INDEX IF NOT EXISTS hub_activity ON events(chain,hub,time DESC);
  CREATE INDEX IF NOT EXISTS user_activity ON events(chain,owner,time DESC);
  CREATE TABLE IF NOT EXISTS changes(chain INTEGER,block INTEGER,hash TEXT,idx INTEGER,spoke TEXT,reserve TEXT,owner TEXT,shares TEXT);
  CREATE INDEX IF NOT EXISTS reserve_changes ON changes(chain,spoke,reserve,block);
  CREATE TABLE IF NOT EXISTS samples(chain INTEGER,block INTEGER,time INTEGER,kind TEXT,address TEXT,reserve TEXT,data TEXT,PRIMARY KEY(chain,kind,address,reserve,time));
  CREATE TABLE IF NOT EXISTS samples_done(chain INTEGER,block INTEGER,time INTEGER,PRIMARY KEY(chain,time));
  CREATE TABLE IF NOT EXISTS verified(chain INTEGER PRIMARY KEY, block INTEGER,hash TEXT);
  CREATE TABLE IF NOT EXISTS coverage(chain INTEGER PRIMARY KEY, start INTEGER);
  CREATE TABLE IF NOT EXISTS catalog(chain INTEGER PRIMARY KEY, fingerprint TEXT);
  PRAGMA user_version=1;
  COMMIT;
  `);
  }
  close() {
    this.db.close();
  }
  quota(mib: number) {
    const bytes = Number(this.db.prepare('PRAGMA page_size').get()!.page_size);
    if (!Number.isSafeInteger(mib) || mib <= 0) throw Error('A positive storage budget is required');
    const pages = Math.floor((mib * 1024 * 1024) / bytes);
    const actual = this.db.prepare('PRAGMA max_page_count=' + pages).get()!.max_page_count;
    if (Number(actual) > pages) throw Error('Database already exceeds storage budget');
  }
  markVerified(chain: number, block: number, hash: string) {
    const tip = this.tip(chain);
    if (tip?.last !== block || tip.hash !== hash) throw Error('Coverage changed during verification');
    this.db.prepare('INSERT OR REPLACE INTO verified VALUES(?,?,?)').run(chain, block, hash);
  }
  private atomic(fn: () => void) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      fn();
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  startTime(chain: number, time: number) {
    this.db.prepare('INSERT OR REPLACE INTO coverage VALUES(?,?)').run(chain, time);
  }
  bind(chain: number, fingerprint: string) {
    const row = this.db.prepare('SELECT fingerprint FROM catalog WHERE chain=?').get(chain);
    if (row && row.fingerprint !== fingerprint)
      throw Error('Deployment set changed. Backfill a separate index before switching databases.');
    this.db.prepare('INSERT OR IGNORE INTO catalog VALUES(?,?)').run(chain, fingerprint);
  }
  tip(chain: number): Tip | undefined {
    return this.db.prepare('SELECT first,last,hash,time FROM ranges WHERE chain=? ORDER BY last DESC LIMIT 1').get(chain) as
      | Tip
      | undefined;
  }
  first(chain: number) {
    return this.db.prepare('SELECT first FROM ranges WHERE chain=? ORDER BY last LIMIT 1').get(chain)?.first as number | undefined;
  }
  append(r: Range) {
    this.atomic(() => {
      const tip = this.tip(r.chainId);
      if (tip?.last === r.last && tip.hash === r.hash && tip.first === r.first) return;
      if ((tip && tip.last + 1 !== r.first) || r.first > r.last) throw Error('Non-contiguous block range');
      const insert = this.db.prepare('INSERT INTO events VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
      const delta = this.db.prepare('INSERT INTO changes VALUES(?,?,?,?,?,?,?,?)');
      for (const e of r.events) {
        if (e.chainId !== r.chainId || e.block < r.first || e.block > r.last) throw Error('Event outside block range');
        insert.run(e.chainId, e.block, e.hash, e.idx, e.time, e.spoke, e.hub, e.reserve, e.owner, e.type, e.symbol, e.amount);
        for (const [owner, shares] of e.changes) delta.run(e.chainId, e.block, e.hash, e.idx, e.spoke, e.reserve, owner, String(shares));
      }
      this.db.prepare('INSERT INTO ranges VALUES(?,?,?,?,?)').run(r.chainId, r.first, r.last, r.hash, r.time);
    });
  }
  rewind(chain: number, height: number) {
    this.atomic(() => {
      this.db.prepare('DELETE FROM ranges WHERE chain=? AND last>?').run(chain, height);
      const kept = this.tip(chain)?.last ?? -1;
      for (const table of ['events', 'changes', 'samples', 'samples_done', 'verified'])
        this.db.prepare('DELETE FROM ' + table + ' WHERE chain=? AND block>?').run(chain, kept);
    });
  }
  balances(chain: number, spoke: string, reserve: string) {
    const byAddress = new Map<string, bigint>();
    for (const r of this.db
      .prepare('SELECT owner,shares FROM changes WHERE chain=? AND spoke=? AND reserve=?')
      .iterate(chain, spoke, reserve)) {
      const owner = String(r.owner);
      byAddress.set(owner, (byAddress.get(owner) ?? 0n) + BigInt(String(r.shares)));
    }
    return byAddress;
  }
  sample(chain: number, block: number, time: number, kind: string, address: string, reserve: string, data: unknown) {
    this.db
      .prepare('INSERT OR REPLACE INTO samples VALUES(?,?,?,?,?,?,?)')
      .run(chain, block, time, kind, address, reserve, JSON.stringify(data));
  }
  batch(
    chain: number,
    block: number,
    time: number,
    rows: { kind: string; address: string; reserve: string; data: unknown }[],
    complete = true
  ) {
    this.atomic(() => {
      if (!complete) this.db.prepare("DELETE FROM samples WHERE chain=? AND kind='holders'").run(chain);
      for (const r of rows) this.sample(chain, block, time, r.kind, r.address, r.reserve, r.data);
      if (complete) this.db.prepare('INSERT OR REPLACE INTO samples_done VALUES(?,?,?)').run(chain, block, time);
    });
  }
  sampled(chain: number, time: number) {
    return !!this.db.prepare('SELECT 1 FROM samples_done WHERE chain=? AND time=?').get(chain, time);
  }
  series(chain: number, kind: string, address: string, reserve: string, min: number) {
    return this.db
      .prepare('SELECT block,time,data FROM samples WHERE chain=? AND kind=? AND address=? AND reserve=? AND time>=? ORDER BY time')
      .all(chain, kind, address, reserve, min)
      .map((row) => ({ block: Number(row.block), time: Number(row.time), data: JSON.parse(String(row.data)) }));
  }
  private activity(chain: number, filter: 'owner' | 'hub', value: string, n: number, skip: number) {
    return this.db
      .prepare(
        `SELECT block,idx,chain as chainId,time,hash as txHash,owner as user,type,spoke,symbol,amount FROM events WHERE chain=? AND ${filter}=? AND type IN ('Borrow','Supply','Withdraw','Repay') ORDER BY time DESC,block DESC,idx DESC LIMIT ? OFFSET ?`
      )
      .all(chain, value, n, skip);
  }
  answer(query: Query, names: Map<string, string>, now = Date.now()) {
    this.db.exec('BEGIN');
    try {
      const result = this.readSnapshot(query, names, now);
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  private readSnapshot(query: Query, names: Map<string, string>, now: number) {
    const chains = query.kind === 'activity' ? query.chains : [query.chainId];
    const blocks: Record<number, number> = {};
    let asOf = now;
    for (const c of chains) {
      const tip = this.tip(c);
      if (
        !tip ||
        !this.db.prepare('SELECT 1 FROM verified WHERE chain=? AND block=? AND hash=?').get(c, tip.last, tip.hash) ||
        now - tip.time > maxAgeMs ||
        tip.time > now + 60000
      )
        throw Error('Index updating');
      blocks[c] = tip.last;
      asOf = Math.min(asOf, tip.time);
    }
    let data: unknown;
    if (query.kind === 'activity' || query.kind === 'hubActivity') {
      const n = query.kind === 'activity' ? 50 : 10;
      const skip = query.kind === 'activity' ? Number(query.cursor ?? 0) : 0;
      const events = chains
        .flatMap((c) =>
          query.kind === 'activity'
            ? this.activity(c, 'owner', query.user.toLowerCase(), skip + n + 1, 0)
            : this.activity(c, 'hub', query.hub.toLowerCase(), n, 0)
        )
        .sort(
          (a, b) =>
            Number(b.time) - Number(a.time) ||
            Number(b.chainId) - Number(a.chainId) ||
            Number(b.block) - Number(a.block) ||
            Number(b.idx) - Number(a.idx)
        );
      const items = events.slice(skip, skip + n).map((r) => ({
        chainId: r.chainId,
        user: r.user,
        spoke: r.spoke,
        spokeName: names.get(r.chainId + ':' + r.spoke),
        txHash: r.txHash,
        symbol: r.symbol,
        amount: r.amount,
        type: r.type,
        timestamp: new Date(Number(r.time)).toISOString()
      }));
      data = query.kind === 'activity' ? { items, next: events.length > skip + n ? String(skip + n) : undefined } : items;
    } else {
      const target = query.kind === 'hubHistory' ? query.hub : query.spoke;
      const min = query.kind === 'holders' ? now - maxAgeMs : Math.max(0, asOf - windows[query.window] * 86400000);
      const rows = this.series(query.chainId, query.kind, target.toLowerCase(), query.kind === 'hubHistory' ? '' : query.reserve, min);
      const last = rows.at(-1);
      const finalHour = Math.floor(asOf / 3600000) * 3600000;
      if (!last || now - last.time > maxAgeMs) throw Error('History unavailable');
      asOf = last.time;
      blocks[query.chainId] = last.block;
      if (query.kind === 'holders') {
        if (last.block !== this.tip(query.chainId)?.last) throw Error('Holder snapshot not reconciled');
        data = last.data;
      } else {
        const origin = this.db.prepare('SELECT start FROM coverage WHERE chain=?').get(query.chainId)?.start;
        if (origin === undefined || rows.length < 2) throw Error('History backfill incomplete');
        // Coverage begins when this reserve or the first reserve of this hub was listed.
        const listing =
          query.kind === 'hubHistory'
            ? this.db
                .prepare("SELECT min(time) t FROM events WHERE chain=? AND hub=? AND type='AddReserve'")
                .get(query.chainId, target.toLowerCase())
            : this.db
                .prepare("SELECT min(time) t FROM events WHERE chain=? AND spoke=? AND reserve=? AND type='AddReserve'")
                .get(query.chainId, target.toLowerCase(), query.reserve);
        const hour = 3600000;
        const start = Math.max(min, Number(origin), Number(listing?.t ?? 0));
        const needed = Math.ceil(start / hour) * hour;
        const active = rows.filter((r) => r.time >= needed);
        if (active.length < 2 || active.length !== (finalHour - needed) / hour + 1 || active.some((x, i) => x.time !== needed + i * hour))
          throw Error('Incomplete series');
        const points = active.map((r) => ({ date: new Date(r.time).toISOString(), ...r.data }));
        if (query.kind === 'apy') {
          const rates = (key: 'supply' | 'borrow') => points.map((p) => ({ date: p.date, rate: p[key] }));
          data = { supply: rates('supply'), borrow: rates('borrow') };
        } else data = points;
      }
    }
    if (!validateSection(query, data)) throw Error('Invalid index response');
    return { version: 1, query, asOf: new Date(asOf).toISOString(), blocks, data };
  }
}
