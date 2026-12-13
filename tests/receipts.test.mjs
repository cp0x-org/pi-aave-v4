import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/utils/receipts.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
});
const { ReceiptBook, operationKey, unresolved } = await import('data:text/javascript,' + encodeURIComponent(outputText));
const owner = '0x' + 'a'.repeat(40);
const first = '0x' + '1'.repeat(64);
const second = '0x' + '2'.repeat(64);
const intent = { owner, chainId: 1, operation: 'primary', label: 'Test action', summary: 'Action 10' };
const key = operationKey(intent);
const storage = () => {
  const records = new Map();
  return { getItem: (name) => records.get(name) ?? null, setItem: (name, v) => records.set(name, v) };
};
const success = async ({ hash }) => ({ status: 'success', transactionHash: hash });
const submit = (book, write, wait) => book.submit(intent, write, wait);
const offline = async () => {
  throw new Error('RPC disconnected');
};

test('a wallet rejection leaves no receipt and unlocks the form', async () => {
  const book = new ReceiptBook(storage());
  await assert.rejects(
    submit(
      book,
      async () => {
        throw new Error('declined');
      },
      success
    ),
    /declined/
  );
  assert.equal(book.latest(key), undefined);
  assert.equal((await submit(book, async () => first, success)).status, 'confirmed');
});

test('save immediately, distinguish owners, hold the lock and observe once after a reload', async () => {
  const db = storage();
  const book = new ReceiptBook(db);
  let submitted = 0;
  const sign = async () => {
    submitted++;
    return first;
  };
  let saved;
  const pending = submit(book, sign, async () => {
    saved = new ReceiptBook(db).latest(key);
    return offline();
  });
  await assert.rejects(submit(book, sign, success));
  const result = await pending;
  assert.equal(saved.hash, first);
  assert.equal(saved.originalHash, first);
  assert.equal(saved.summary, intent.summary);
  assert.equal(result.status, 'unknown');
  assert.ok(unresolved(result));
  const restored = new ReceiptBook(db);
  for (const change of [{ chainId: 8453 }, { owner: '0x' + 'b'.repeat(40) }, { operation: 'other' }]) {
    assert.equal(restored.latest(operationKey({ ...intent, ...change })), undefined);
  }
  await assert.rejects(submit(restored, sign, success));
  let reads = 0;
  const wait = async (params) => {
    reads++;
    assert.equal(params.hash, first);
    return success(params);
  };
  await Promise.all([restored.check(key, wait), restored.check(key, wait)]);
  assert.equal(reads, 1);
  assert.equal(submitted, 1);
  assert.equal(restored.history(key).length, 1);
  assert.equal(new ReceiptBook(db).latest(key).status, 'confirmed');
});

test('the next draft cannot overwrite an unresolved transaction', async () => {
  const book = new ReceiptBook(storage());
  await submit(book, async () => first, offline);
  const b = { ...intent, chainId: 8453, summary: 'Other draft' };
  await book.submit(b, async () => second, success);
  assert.equal(book.latest(operationKey(b)).hash, second);
  assert.ok(unresolved(book.latest(key)));
  await book.check(key, async () => ({ status: 'reverted', transactionHash: first }));
  assert.equal(book.latest(key).status, 'reverted');
  assert.equal(book.latest(operationKey(b)).status, 'confirmed');
});

for (const [reason, expected] of [
  ['repriced', 'confirmed'],
  ['replaced', 'replaced'],
  ['cancelled', 'cancelled']
]) {
  test('record replacement without resubmission: ' + reason, async () => {
    const db = storage();
    const book = new ReceiptBook(db);
    const result = await submit(
      book,
      async () => first,
      async ({ onReplaced }) => {
        const receipt = { transactionHash: second, status: 'success' };
        onReplaced({ reason, transaction: { hash: second }, replacedTransaction: { hash: first }, transactionReceipt: receipt });
        return receipt;
      }
    );
    assert.equal(result.status, expected);
    const [row] = new ReceiptBook(db).history(key);
    assert.equal(row.originalHash, first);
    assert.equal(row.hash, second);
    assert.equal(row.status, expected);
  });
}

test('an unrelated or inconclusive receipt does not certify success', async () => {
  for (const receipt of [{ status: 'success', transactionHash: second }, { status: 'pending', transactionHash: first }, {}]) {
    const book = new ReceiptBook(storage());
    const result = await submit(
      book,
      async () => first,
      async () => receipt
    );
    assert.equal(result.status, 'unknown');
  }
});

test('a storage error cannot be confused with a failed on-chain transaction', async () => {
  const book = new ReceiptBook({
    getItem() {
      return null;
    },
    setItem() {
      throw new Error('full');
    }
  });
  const value = await submit(book, async () => first, offline);
  assert.equal(value.volatile, true);
  assert.equal(book.latest(key).hash, first);
  assert.equal((await book.check(key, success)).status, 'confirmed');
});
