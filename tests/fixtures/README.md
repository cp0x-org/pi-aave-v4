# Fixtures

Snapshots of on-chain Aave V4 data (and the public API's view of the same block, when available) used by `tests/math.test.ts`.

Regenerate with:

```bash
pnpm tsx scripts/capture-fixtures.ts --chain 1 --spoke <spokeAddress> --user <addressWithPosition> [--block N]
```

A user with an open borrow position can be found from recent `Borrow` events of the spoke (topic 3 = user).
Tests pick up every `*.json` in this folder. Public RPCs usually serve only recent blocks, so omit `--block` unless you use an archive node.
