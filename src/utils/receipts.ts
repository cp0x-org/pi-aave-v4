import type { Address, Hash } from 'viem';

export type Scope = { owner: Address; chainId: number; operation: string };
export type Intent = Scope & {
  label: string;
  summary: string;
  claim?: string;
  planId?: string;
  index?: number;
  stepKind?: string;
  draft?: string;
  remainingLabels?: string[];
};
export type ReceiptStatus = 'waiting' | 'unknown' | 'confirmed' | 'reverted' | 'cancelled' | 'replaced';
type Replacement = 'repriced' | 'cancelled' | 'replaced';
interface Receipt {
  transactionHash: Hash;
  status: 'success' | 'reverted';
}
export type Proof = { nonce: number; height: string; fingerprint: Hash };
export type Lookup = { owner: Address; proof?: Proof; remember: (proof: Proof) => void };
export type Wait = (
  options: {
    hash: Hash;
    onReplaced: (event: {
      reason: Replacement;
      transactionReceipt: Receipt;
      transaction: { hash: Hash };
      replacedTransaction: { hash: Hash };
    }) => void;
  },
  binding: Lookup
) => Promise<Receipt>;

export type Tracked = Intent & {
  originalHash: Hash;
  hash: Hash;
  status: ReceiptStatus;
  replacement?: Replacement;
  proof?: Proof;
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
    (r.claim === undefined || typeof r.claim === 'string') &&
    (r.planId === undefined || (typeof r.planId === 'string' && Number.isSafeInteger(r.index))) &&
    (r.remainingLabels === undefined || (Array.isArray(r.remainingLabels) && r.remainingLabels.every((s) => typeof s === 'string'))) &&
    (r.proof === undefined ||
      (r.proof &&
        Number.isSafeInteger(r.proof.nonce) &&
        r.proof.nonce >= 0 &&
        typeof r.proof.height === 'string' &&
        /^[0-9]{1,24}$/.test(r.proof.height) &&
        validHash(r.proof.fingerprint))) &&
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

  isSigning(key: string) {
    return this.signing.has(key);
  }

  latest(key: string) {
    return this.rows.find((row) => operationKey(row) === key || (row.claim && operationKey({ ...row, operation: row.claim }) === key));
  }

  plan(tx: Tracked) {
    if (!tx.planId) return [tx];
    return this.history(operationKey(tx))
      .filter((row) => row.planId === tx.planId)
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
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
    const keys = intent.claim ? [key, operationKey({ ...intent, operation: intent.claim })] : [key];
    if (keys.some((k) => this.signing.has(k) || unresolved(this.latest(k)))) throw new Error('Transaction already pending');
    for (const k of keys) this.signing.add(k);
    for (const notify of this.listeners) notify();
    try {
      const hash = await sign();
      this.save({ ...intent, hash, originalHash: hash, status: 'waiting' });
      return await this.check(key, wait);
    } finally {
      for (const k of keys) this.signing.delete(k);
      for (const notify of this.listeners) notify();
    }
  }

  // The retry path cannot access the wallet or continue another step.
  check(requestKey: string, wait: Wait): Promise<Tracked> {
    const row = this.latest(requestKey);
    if (!row) return Promise.reject(new Error('No transaction to check'));
    const key = operationKey(row);
    const inflight = this.reads.get(key);
    if (inflight) return inflight;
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
    let candidate: { hash: Hash; replacement: Replacement; status: Receipt['status'] } | undefined;
    try {
      const receipt = await wait(
        {
          hash: row.hash,
          onReplaced: ({ reason, transactionReceipt, transaction, replacedTransaction }) => {
            if (
              candidate ||
              replacedTransaction?.hash !== row.hash ||
              !validHash(transaction?.hash) ||
              transaction.hash !== transactionReceipt?.transactionHash ||
              !['repriced', 'replaced', 'cancelled'].includes(reason)
            ) {
              ambiguous = true;
              return;
            }
            // Keep the original proof bound to the original hash until both
            // observer results agree and the replacement has a final status.
            candidate = { hash: transactionReceipt.transactionHash, replacement: reason, status: transactionReceipt.status };
          }
        },
        {
          owner: row.owner,
          proof: row.proof,
          remember: (proof) => {
            row = this.save({ ...row, proof });
          }
        }
      );
      if (
        ambiguous ||
        receipt.transactionHash !== (candidate?.hash ?? row.hash) ||
        (candidate && candidate.status !== receipt.status) ||
        (receipt.status !== 'success' && receipt.status !== 'reverted')
      ) {
        return this.save({ ...row, status: 'unknown' });
      }
      if (candidate) row = { ...row, hash: candidate.hash, replacement: candidate.replacement };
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
