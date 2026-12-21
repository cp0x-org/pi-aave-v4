# Independent Aave V4 history

The optional index reads finalized chain data. It serves the reserve supply and borrow rate charts, hub charts, top depositors, account activity and hub activity. The client tries its configured GraphQL endpoint first. Each section can fall back independently. Wallet requests and position checks never use these responses.

## Configuration

Use Node 22.15 or newer with the dependencies from the project lockfile, including tsx. Keep the index outside the static site. Leave AAVE_API_URL enabled and set AAVE_HISTORY_URL in public/config.js to the same-origin path `/aave-history/v1` only after configuring the reverse proxy. A null primary URL disables external data sections. A null history URL disables failover.

The two processes use the same absolute HISTORY_DB path on local storage. Give the writer exclusive access to updates, and the reader access to the SQLite database and its WAL. Only the writer needs RPC credentials. Run the reader under a service manager and run the writer as a scheduled, non-overlapping job. Use separate database files when testing a new deployment set. The reader and writer require schema version 1, which includes reserve listing events. Rebuild older unversioned indexes into a new file and switch after verification. Never expose RPC addresses or database files through the proxy.

| Command | Operation |
| --- | --- |
| `pnpm check:deployments` | Compare the bundled markets and read-only index catalog with the current deployment registry and API. Validate changes to the catalog before starting a new backfill. |
| `pnpm history:sync` | Read each configured archive RPC through the finalized block, check ownership and add hourly samples, newest first. Repeated runs continue from stored checkpoints. |
| `pnpm history:serve` | Bind the reader to loopback on HISTORY_PORT, default 4372. Proxy only the JSON POST path `/aave-history/v1`. Disable request body logging and apply per-client rate limits. |

Set HISTORY_RPC_1, HISTORY_RPC_8453, HISTORY_RPC_43114 and HISTORY_RPC_5042 for Ethereum, Base, Avalanche and Arc. Each archive endpoint must support historical calls, code, block headers and finalized block selection. By default it also supplies event logs. The history catalog includes additional read-only markets. The wallet configuration is independent. If the catalog changes, build and verify a separate database before switching the reader.

If the archive limits log queries, set a separate server-side endpoint such as `HISTORY_LOGS_RPC_8453` or `HISTORY_LOGS_RPC_43114`. It must serve the full log history, chain ID, headers and finalized height. The writer uses the lower finalized height and checks that the block hashes agree. A failed range is retried from the saved checkpoint on the next run. On a new Base or Avalanche index, the writer checks for proxy code immediately before and at the first deployment. An inconsistent boundary stops the import.

`HISTORY_BLOCKS_<chain ID>` overrides the global `HISTORY_BLOCKS` limit for a network. With neither setting, the default is 2000 blocks per log request, or 100 on Avalanche when using a single provider. Set `HISTORY_BLOCKS_43114=100` for a separate log provider with the same restriction.

HISTORY_BUCKETS limits each run to 24 new hourly samples per chain by default. HISTORY_MIB sets the SQLite page budget, default 4096 MiB. Reserve additional space for the write-ahead log. Apply storage and log quotas at deployment and monitor growth, checkpoint lag and the sync exit status. A full disk, missing archive range, inconsistent share ledger or unverified deployment requires investigation. Preserve the existing database during recovery.

## Data semantics

- Log ordering uses the block and log index. User activity follows the position owner even for gateway operations. The activity lists show supply, withdrawal, borrow and repay events. Token amounts are historical. There is no conversion at current prices.
- Depositor shares include liquidation transfers. Before serving the ranking, the writer reconciles the sum with the reserve and checks the largest balances against the Spoke. A failed check keeps that update unavailable.
- Snapshots use the first finalized block at or after each UTC hour and the base protocol rates. Each hub asset is counted once. A missing price or an incomplete set prevents publishing a total. Windows are rolling 1, 7, 30, 180 or 365 days, or all indexed history. These are hourly point samples. GraphQL can provide different interval averages, underlying yields and external incentives.
- The API rejects missing network coverage, incomplete series and checkpoints older than two hours. Valid empty responses from the primary remain empty. Failover results show a source and timestamp. The next successful primary request restores the standard display.
- The index is local to a deployment. Inspect the service response for each chain and test a GraphQL failure in a staging browser before switching the public configuration. Confirm recovery, a real reserve and hub chart, a holder page and activity for an address with known transactions.
