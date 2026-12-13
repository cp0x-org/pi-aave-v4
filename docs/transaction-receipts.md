# Tracking a submitted transaction

The current form describes a draft. A transaction that already has a hash
belongs to the account and chain that submitted it. A form reset never
settles an operation. An RPC error does not prove a revert.

| Stage | Evidence | Behaviour |
|---|---|---|
| Draft | Selected chain, owner and intended action | Validate the wallet context and reject a second submission while the first is unresolved. |
| Wallet prompt | Submission in progress, no hash yet | Keep a synchronous lock. A refusal releases it without adding a transaction. |
| Submitted | Original hash and intent | Save before waiting. Observe on the original network even after navigation. |
| Observation unavailable | RPC timeout, error or ambiguous receipt | Keep the hash visible and offer a read-only status check. No extra signature. |
| Replacement | Verified sender, nonce, block, call fingerprint and receipt | Keep both hashes. A fee-only replacement continues the original action. A cancellation or different action cannot confirm it. |
| Final | Receipt with a matching transaction hash | Distinguish a successful receipt and a revert. Refresh relevant balances. |
| Reload | Same browser tab | Restore by chain, account and action scope. Never reconstruct a wallet request from storage. A manual check can only read a receipt. |
| Storage unavailable | Browser rejects a storage operation | Keep the in-memory record and indicate that reload recovery is unavailable. |

Verify the sender even when the original transaction becomes visible during a retry.
Retain its nonce, observed block and a fingerprint of recipient, value and input. After an outage, look
up the block that consumed the nonce and check the sender, hash, receipt and
block again. No verified nonce means no automatic attribution of a different
hash. Continue checking the original hash or report the observation as unknown.
A replacement must match the mined receipt, including its status and block.
Keep the original binding when a provider returns a contradictory or incomplete
receipt, so a subsequent check can verify the same nonce.

Offline checks cover rejection before a hash, a synchronous double click, a
timeout, reload, owner and network changes, late confirmation, cancellation,
replacement and a reverted receipt. No account credentials or live writes.

Run `pnpm test` for transaction and protocol checks. Run `pnpm test:layout` to
render the production stepper with every market in the captured Ethereum
fixture, alternate unresolved and replaced statuses, and both explorer links.
The layout check requires Chromium for the pinned Playwright version.

An uninterrupted plan may continue only in its original wallet and reserve context. A later status check must not submit the next step. Rebuild the rest from refreshed on-chain state and a new explicit action.

## Position refresh and partial plans

| Event | Read and invalidation scope | Continuation |
| --- | --- | --- |
| An original or fee-only replacement confirms | Cancel pre-confirmation reads, invalidate hub markets on the chain, wallet balances and position caches on every affected spoke. Require another successful read for the submitted owner and spoke. | The original run can proceed only while its wallet, chain, operation and draft context still match. |
| A different action is mined | Re-read the same caches, even if a status check outlives its form. | Never sign a subsequent step of the original plan. |
| Two confirmations share queries | Coalesce a batch before reads start. A later confirmation goes in the next batch on that chain. | Each submitted position must have advanced in the cache. |
| A read fails, pauses, is absent or is disabled | Retain the receipt and allow a fresh, read-only check. | No continuation from an old successful value. |
| A later wallet prompt or simulation fails | Retain the earlier receipt and failed step through the input reset. Keep labels of future steps for recovery. | Reload shows which steps have no recorded submissions. No replay. |
