import { keccak256, stringToHex, type Address, type Hash } from 'viem';
import type { Lookup, Wait } from './receipts';

type Transaction = {
  hash: Hash;
  from: Address;
  to: Address | null;
  nonce: number;
  input: Hash;
  value: bigint;
  blockNumber: bigint | null;
};
type Reader = {
  getTransaction: (args: { hash: Hash }) => Promise<Transaction>;
  getBlockNumber: () => Promise<bigint>;
  getTransactionCount: (args: { address: Address; blockNumber: bigint }) => Promise<number>;
  getBlock: (args: {
    blockNumber: bigint;
    includeTransactions: true;
  }) => Promise<{ number: bigint; hash: Hash; transactions: Transaction[] }>;
  getTransactionReceipt: (args: { hash: Hash }) => Promise<{ transactionHash: Hash; blockHash: Hash; status: 'success' | 'reverted' }>;
};

function fingerprint(tx: Transaction) {
  return keccak256(stringToHex([tx.to?.toLowerCase(), tx.value.toString(), tx.input.toLowerCase()].join(':')));
}

// The public client remains bound to the submission chain. If historical
// reads are unsupported, the ordinary hash wait is still available.
export async function recoverByNonce(client: Reader, options: Parameters<Wait>[0], binding: Lookup) {
  const { owner, proof } = binding;
  try {
    if (!proof) {
      const tx = await client.getTransaction({ hash: options.hash });
      if (tx.hash !== options.hash || tx.from.toLowerCase() !== owner.toLowerCase() || !Number.isSafeInteger(tx.nonce) || tx.nonce < 0)
        return;
      const height = tx.blockNumber ?? (await client.getBlockNumber());
      binding.remember({ nonce: tx.nonce, height: String(height), fingerprint: fingerprint(tx) });
      return;
    }
    const count = async (blockNumber: bigint) => {
      const value = await client.getTransactionCount({ address: owner, blockNumber });
      if (!Number.isSafeInteger(value) || value < 0) throw Error('Invalid nonce evidence');
      return value;
    };
    let high = await client.getBlockNumber();
    if ((await count(high)) <= proof.nonce) return;
    // Locate the block which consumed the exact nonce. An untrusted clock
    // or timestamp is never used to infer which payment was included.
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
      (tx) => tx.from.toLowerCase() === owner.toLowerCase() && tx.nonce === proof.nonce && tx.blockNumber === low
    );
    if (candidates.length !== 1) return;
    const tx = candidates[0];
    const receipt = await client.getTransactionReceipt({ hash: tx.hash });
    if (receipt.transactionHash !== tx.hash || receipt.blockHash !== block.hash) return;
    if (tx.hash !== options.hash) {
      const reason =
        fingerprint(tx) === proof.fingerprint
          ? 'repriced'
          : tx.to?.toLowerCase() === owner.toLowerCase() && tx.value === 0n && tx.input === '0x'
            ? 'cancelled'
            : 'replaced';
      options.onReplaced({ reason, transaction: tx, transactionReceipt: receipt, replacedTransaction: { hash: options.hash } });
    }
    return receipt;
  } catch {
    return;
  }
}
