import type { Address, Hash } from 'viem';

export type Scope = { owner: Address; chainId: number; operation: string };
export type Intent = Scope & { label: string; summary: string };
export type ReceiptStatus = 'waiting' | 'unknown' | 'confirmed' | 'reverted' | 'cancelled' | 'replaced';
type Replacement = 'repriced' | 'cancelled' | 'replaced';
interface Receipt {
  transactionHash: Hash;
  status: 'success' | 'reverted';
}
export type Wait = (options: {
  hash: Hash;
  onReplaced: (event: { reason: Replacement; transactionReceipt: Receipt; replacedTransaction: { hash: Hash } }) => void;
}) => Promise<Receipt>;

export type Tracked = Intent & {
  originalHash: Hash;
  hash: Hash;
  status: ReceiptStatus;
  replacement?: Replacement;
  volatile?: boolean;
};

export const operationKey = (scope: Scope) => [scope.chainId, scope.owner.toLowerCase(), scope.operation].join(':');
export const unresolved = (row?: Tracked) => row?.status === 'waiting' || row?.status === 'unknown';

const validHash = (value: unknown): value is Hash => typeof value === 'string' && /^0x[0-9a-f]{64}$/i.test(value);

function validRecord(value: unknown): value is Tracked {
  if (!value || typeof value !== 'object') return false;
  const r = value as Partial<Tracked>;
  return (
    Number.isSafeInteger(r.chainId) &&
    Number(r.chainId) > 0 &&
    typeof r.owner === 'string' &&
    /^0x[0-9a-f]{40}$/i.test(r.owner) &&
    typeof r.operation === 'string' &&
    typeof r.label === 'string' &&
    typeof r.summary === 'string' &&
    validHash(r.hash) &&
    validHash(r.originalHash) &&
    (r.replacement === undefined || ['repriced', 'cancelled', 'replaced'].includes(r.replacement)) &&
    ['waiting', 'unknown', 'confirmed', 'reverted', 'cancelled', 'replaced'].includes(r.status ?? '')
  );
}

type StoragePort = Pick<Storage, 'getItem' | 'setItem'>;
const storageKey = 'pi-aave-v4:receipts:v1';

// Storage contains display data and hashes only, never calldata or a signing callback.
export class ReceiptBook {
  private rows: Tracked[] = [];
  private signing = new Set<string>();
  private reads = new Map<string, Promise<Tracked>>();
  private listeners = new Set<() => void>();
  private storage?: StoragePort;

  constructor(storage?: StoragePort) {
    try {
      this.storage = storage ?? window.sessionStorage;
      const saved = JSON.parse(this.storage.getItem(storageKey) ?? '[]');
      if (Array.isArray(saved)) this.rows = saved.filter(validRecord);
    } catch {
      // A blocked storage API cannot make a submitted hash disappear from memory.
      this.storage = undefined;
    }
  }

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
    };
  };

  latest(key: string) {
    return this.rows.find((row) => operationKey(row) === key);
  }

  history(key: string) {
    return this.rows.filter((row) => operationKey(row) === key);
  }

  private save(row: Tracked) {
    const key = operationKey(row);
    this.rows = [row, ...this.rows.filter((r) => operationKey(r) !== key || r.originalHash !== row.originalHash)];
    try {
      if (!this.storage) throw new Error('Session storage unavailable');
      this.storage.setItem(storageKey, JSON.stringify(this.rows));
    } catch {
      row = { ...row, volatile: true };
      this.rows[0] = row;
    }
    for (const notify of this.listeners) notify();
    return row;
  }

  async submit(intent: Intent, sign: () => Promise<Hash>, wait: Wait): Promise<Tracked> {
    const key = operationKey(intent);
    if (this.signing.has(key) || unresolved(this.latest(key))) throw new Error('Transaction already pending');
    this.signing.add(key);
    try {
      const hash = await sign();
      this.save({ ...intent, hash, originalHash: hash, status: 'waiting' });
      return await this.check(key, wait);
    } finally {
      this.signing.delete(key);
    }
  }

  // The retry path cannot access the wallet or continue another step.
  check(key: string, wait: Wait): Promise<Tracked> {
    const inflight = this.reads.get(key);
    if (inflight) return inflight;
    const row = this.latest(key);
    if (!row) return Promise.reject(new Error('No transaction to check'));
    if (!unresolved(row)) return Promise.resolve(row);
    const task = Promise.resolve()
      .then(() => this.observe(row, wait))
      .finally(() => this.reads.delete(key));
    this.reads.set(key, task);
    return task;
  }

  private async observe(initial: Tracked, wait: Wait) {
    let row = initial.status === 'waiting' ? initial : this.save({ ...initial, status: 'waiting' });
    let ambiguous = false;
    try {
      const receipt = await wait({
        hash: row.hash,
        onReplaced: ({ reason, transactionReceipt, replacedTransaction }) => {
          if (replacedTransaction.hash !== row.hash || !validHash(transactionReceipt.transactionHash)) {
            ambiguous = true;
            return;
          }
          row = this.save({ ...row, hash: transactionReceipt.transactionHash, replacement: reason });
        }
      });
      if (ambiguous || receipt.transactionHash !== row.hash || (receipt.status !== 'success' && receipt.status !== 'reverted')) {
        return this.save({ ...row, status: 'unknown' });
      }
      const status =
        row.replacement === 'cancelled' || row.replacement === 'replaced'
          ? row.replacement
          : receipt.status === 'success'
            ? 'confirmed'
            : 'reverted';
      return this.save({ ...row, status });
    } catch {
      return this.save({ ...row, status: 'unknown' });
    }
  }
}

export const receipts = new ReceiptBook();
