import { keccak256, stringToHex, type Address, type Client, type Hash } from 'viem';
import { waitForTransactionReceipt } from 'viem/actions';
import type { Lookup, Proof, Wait } from './receipts';

type Transaction = {
  hash: Hash;
  from: Address;
  to: Address | null;
  nonce: number;
  input: Hash;
  value: bigint;
  blockNumber: bigint | null;
  blockHash?: Hash | null;
};
type Receipt = {
  from: Address;
  transactionHash: Hash;
  blockHash: Hash;
  blockNumber: bigint;
  status: 'success' | 'reverted';
};
type Reader = {
  getTransaction: (args: { hash: Hash }) => Promise<Transaction>;
  getBlockNumber: () => Promise<bigint>;
  getTransactionCount: (args: { address: Address; blockNumber: bigint }) => Promise<number>;
  getBlock: (args: {
    blockNumber: bigint;
    includeTransactions: true;
  }) => Promise<{ number: bigint; hash: Hash; transactions: Transaction[] }>;
  getTransactionReceipt: (args: { hash: Hash }) => Promise<Receipt>;
};
type Options = Parameters<Wait>[0];

function fingerprint(tx: Transaction) {
  return keccak256(stringToHex([tx.to?.toLowerCase(), tx.value.toString(), tx.input.toLowerCase()].join(':')));
}

function sameSender(tx: { from: Address }, owner: Address) {
  return tx.from?.toLowerCase() === owner.toLowerCase();
}

function verifyOriginal(tx: Transaction, hash: Hash, binding: Lookup) {
  if (!sameSender(tx, binding.owner) || tx.hash !== hash || !Number.isSafeInteger(tx.nonce) || tx.nonce < 0) {
    throw Error('Transaction does not match its sender and hash');
  }
  const digest = fingerprint(tx);
  if (binding.proof && (binding.proof.nonce !== tx.nonce || binding.proof.fingerprint !== digest)) {
    throw Error('Transaction conflicts with the saved operation');
  }
  return { nonce: tx.nonce, fingerprint: digest };
}

function verifyMined(tx: Transaction, receipt: Receipt, options: Options, owner: Address, proof: Proof) {
  if (
    (receipt.status !== 'success' && receipt.status !== 'reverted') ||
    !sameSender(receipt, owner) ||
    !sameSender(tx, owner) ||
    tx.nonce !== proof.nonce ||
    tx.hash !== receipt.transactionHash ||
    tx.blockNumber == null ||
    tx.blockNumber !== receipt.blockNumber ||
    !tx.blockHash ||
    tx.blockHash !== receipt.blockHash
  )
    throw Error('Conflicting replacement receipt');
  const sameIntent = fingerprint(tx) === proof.fingerprint;
  if (tx.hash === options.hash) {
    if (!sameIntent) throw Error('Conflicting transaction input');
    return receipt;
  }
  const reason = sameIntent
    ? 'repriced'
    : tx.to?.toLowerCase() === owner.toLowerCase() && tx.value === 0n && tx.input === '0x'
      ? 'cancelled'
      : 'replaced';
  options.onReplaced({ reason, transaction: tx, transactionReceipt: receipt, replacedTransaction: { hash: options.hash } });
  return receipt;
}

export async function recoverByNonce(client: Reader, options: Options, binding: Lookup) {
  const { owner, proof } = binding;
  if (!proof) {
    const tx = await client.getTransaction({ hash: options.hash }).catch(() => undefined);
    if (!tx) return;
    const evidence = verifyOriginal(tx, options.hash, binding);
    // Zero is a safe search lower bound when the height is temporarily unavailable.
    const height = tx.blockNumber ?? (await client.getBlockNumber().catch(() => 0n));
    binding.remember({ ...evidence, height: String(height) });
    return;
  }

  let tx: Transaction;
  let receipt: Receipt;
  try {
    const count = async (blockNumber: bigint) => {
      const value = await client.getTransactionCount({ address: owner, blockNumber });
      if (!Number.isSafeInteger(value) || value < 0) throw Error('Invalid nonce evidence');
      return value;
    };
    let high = await client.getBlockNumber();
    if ((await count(high)) <= proof.nonce) return;
    // Locate the block which consumed this sender's nonce, without using a timestamp.
    let low = BigInt(proof.height);
    if (low > high || (low > 0n && (await count(low - 1n)) > proof.nonce)) low = 0n;
    while (low < high) {
      const mid = (low + high) / 2n;
      if ((await count(mid)) > proof.nonce) high = mid;
      else low = mid + 1n;
    }
    const block = await client.getBlock({ blockNumber: low, includeTransactions: true });
    if (block.number !== low || !block.hash) return;
    const candidates = block.transactions.filter(
      (candidate) => sameSender(candidate, owner) && candidate.nonce === proof.nonce && candidate.blockNumber === low
    );
    if (candidates.length !== 1) return;
    tx = candidates[0];
    if (tx.blockHash !== block.hash) return;
    receipt = await client.getTransactionReceipt({ hash: tx.hash });
  } catch {
    // A provider without historical state can still serve the original receipt.
    return;
  }
  return verifyMined(tx, receipt, options, owner, proof);
}

export async function waitForBoundReceipt(client: Client & Reader, options: Options, binding: Lookup) {
  let proof = binding.proof;
  let active = true;
  const remember = (evidence: Proof) => {
    if (!active || proof) return;
    proof = evidence;
    binding.remember(evidence);
  };
  const recovered = await recoverByNonce(client, options, { ...binding, remember });
  if (recovered) return recovered;
  let conflict = false;
  let replacement: Transaction | undefined;
  // Observe viem's own retries. A pending transaction may propagate to this RPC
  // only after the first lookup. Never mutate the shared wallet client.
  const reader = {
    ...client,
    uid: client.uid + ':receipts:' + binding.owner.toLowerCase(),
    getTransaction: async ({ hash }: { hash: Hash }) => {
      const tx = await client.getTransaction({ hash });
      try {
        const evidence = verifyOriginal(tx, options.hash, { ...binding, proof });
        if (!proof) {
          const height = tx.blockNumber ?? (await client.getBlockNumber().catch(() => 0n));
          remember({ ...evidence, height: String(height) });
        }
      } catch {
        conflict = true;
      }
      return tx;
    }
  };
  try {
    const receipt = await waitForTransactionReceipt(reader, {
      hash: options.hash,
      onReplaced: (event) => {
        if (event.replacedTransaction.hash !== options.hash || !sameSender(event.replacedTransaction, binding.owner)) {
          conflict = true;
          return;
        }
        replacement = event.transaction;
      }
    });
    if (conflict || !sameSender(receipt, binding.owner)) throw Error('Receipt does not match submitting account');
    if (!replacement && receipt.transactionHash === options.hash) return receipt;
    if (!proof || !replacement) throw Error('Replacement evidence unavailable');
    return verifyMined(replacement, receipt, options, binding.owner, proof);
  } finally {
    active = false;
  }
}
