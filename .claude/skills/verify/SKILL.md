---
name: verify
description: Build, launch, and drive this app (Aave V4 interface, React + Vite + MUI) to verify changes at the UI surface.
---

# Verify: aave-v4-interface-cp0x

## Build & launch

```bash
pnpm install
pnpm lint          # eslint + prettier (must be clean)
pnpm test          # vitest (protocol math vs fixtures)
pnpm build         # tsc && vite build
pnpm start         # dev server on http://localhost:3000
```

## Drive (headless browser)

No Playwright in the repo. Use `playwright-core` from a scratch dir with the cached
headless shell at
`~/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-mac-arm64/chrome-headless-shell`
as `executablePath`.

## Routes

- `/dashboard` — positions per network → per spoke (needs connected wallet or watch address)
- `/supply` — supply markets across all spokes of the selected network (works without wallet)
- `/borrow` — borrow markets
- `/market/:chainId/:spoke/:reserveId?action=supply|withdraw|borrow|repay` — reserve details + actions (tabs only for allowed actions)
- `/hub/:chainId/:address` — hub page (aggregated assets, markets, history/activity from API)
- Network selector: `localStorage['aave-v4-selected-chain']` = chain id or `"all"`; chains 1, 43114, 8453, 5042 (Arc)
  Example: `/market/1/0x94e7A5dCbE816e498b89aB752661904E2F56c485/0` (WETH, Main spoke · Core hub)
- Connect Wallet → RainbowKit dialog (`[data-rk] [role="dialog"]`)

## Gotchas

- MUI `Typography variant="h2"` often renders as `span` — don't select by tag.
- Nav tabs (Dashboard/Supply/Borrow) live in `src/layout/MainLayout/index.tsx`; `/market/*` highlights Supply or Borrow by `?action=`.
- Expected external requests: RPC endpoints from `src/config/chains.ts` (or the user's custom RPC) and WalletConnect
  (`pulse.walletconnect.org`, `api.web3modal.org`) — console shows 403/allowlist warnings until
  `VITE_WALLETCONNECT_PROJECT_ID` is set. Nothing else should be requested (no Aave Labs API in MVP).
- Data is live on-chain; numbers change between runs. Assert on presence/shape, not exact values.
- For transaction flows use an anvil fork (`anvil --fork-url <rpc>`) and set the custom RPC to `http://127.0.0.1:8545`
  (header gear icon, or `localStorage['aave-v4-rpc'] = '{"1":"http://127.0.0.1:8545"}'`). `pnpm tsx scripts/fork-smoke.ts`
  runs the full plan set headlessly; a mock `window.ethereum` that forwards JSON-RPC to anvil drives the UI flow (see docs/testing-fork.md).
- Watch mode: header button "Watch address" (MUI Tooltip sets aria-label, so locate by text) or `localStorage['aave-v4-watch-address']`.
- Amount input has `aria-label="amount"`; the submit button is the last `button.MuiButton-contained` in the form.
- Without `VITE_WALLETCONNECT_PROJECT_ID` the only outbound hosts are the RPC endpoints.
