# Aave V4 Interface by cp0x

Permissionless, self-hosted web interface for the [Aave V4](https://aave.com/docs/aave-v4) protocol (Hub & Spoke).
Part of the [pi.cp0x.com](https://pi.cp0x.com/) catalogue of permissionless interfaces.

> **Disclaimer.** This is an unofficial interface. It is not affiliated with, endorsed by, or maintained by Aave Labs or the Aave DAO.
> It talks to the deployed Aave V4 smart contracts directly through the RPC endpoint you choose. Use at your own risk.

## Principles

- **On-chain first.** Markets, positions, rates, prices and health factor are read directly from the Spoke/Hub/Oracle contracts via Multicall. No hosted API is required for any core function.
- **No gatekeeping.** No geo-blocking, address screening, trackers or analytics. Fonts and icons are bundled; the only outbound requests are to your RPC (and WalletConnect relay if you configure a project id).
- **Bring your own RPC.** Default public RPCs with fallback; custom RPC per network is stored locally in the browser. If a request shows `ERR_BLOCKED_BY_CLIENT` in the console, a privacy/ad-block extension is blocking that RPC host (e.g. `*.arc.io` is on EasyPrivacy) — whitelist it or pick another endpoint in the RPC settings.
- **Reproducible.** Static Vite build, pinned lockfile, deployable to IPFS or any static host. Anyone can run their own instance.

## Stack

- React 19 + TypeScript + Vite
- MUI 7 (Berry template, cp0x theme)
- wagmi v2 + viem + RainbowKit (wallets, chain switching, multicall)
- @tanstack/react-query (on-chain data cache)
- `@aave-dao/aave-address-book` (Aave V4 addresses and ABIs)

## Features (MVP)

- **Supply / Borrow** — every reserve of every spoke on the selected network with live APY (per-second compounding of the on-chain linear rate, matching the official API), totals, caps, collateral factor and status; filters by hub, spoke and asset.
- **Reserve page** — full parameter set, interest-rate curve from the hub's strategy, your position and HF preview before any action.
- **Dashboard** — per-spoke health factor, risk premium, borrowing power, supplies and borrows (collateral toggle included).
- **Actions** — supply, withdraw (max), borrow, repay (max), collateral on/off, native ETH/AVAX through the NativeTokenGateway. Each flow is a step list (approve → action) with simulation before signing and decoded contract errors.
- **Watch mode** — browse any address without a wallet.
- **RPC settings** — custom endpoint per network (header → gear), applied without reload; defaults with fallback.
- **Wallets** — injected (EIP-6963) and Safe out of the box; WalletConnect only when `VITE_WALLETCONNECT_PROJECT_ID` is set.

Health factor, debt and rates are computed client-side with the same formulas as the Spoke/Hub contracts and verified bit-for-bit against `getUserAccountData` in `pnpm test` (see `tests/`).

## Networks

Ethereum, Avalanche, Base and Arc (every Aave V4 hub and market listed in the address book, excluding treasury and tokenization spokes). Lists and the dashboard can show one network or all of them at once. Deployments are config-driven; see `src/config/deployments.ts`.

Terminology follows pro.aave.com: a Spoke contract is shown as a **market**, a Hub as a **hub** (each hub has its own page with aggregated assets, history and activity).

## Getting started

```bash
pnpm install
pnpm start        # dev server on http://localhost:3000
pnpm build        # tsc + vite build → dist/
pnpm lint         # eslint
pnpm test         # vitest
```

Build-time environment (`.env`, see `.env.example`):

- `VITE_AAVE_API_URL` — Aave V4 GraphQL endpoint (default `https://api.v4.aave.com/graphql`; point it at your own proxy if needed). Used only for rate history, Merkl rewards / underlying yield in APY, top depositors and the activity feed. Leave empty to run fully on-chain without these sections.
- `VITE_WALLETCONNECT_PROJECT_ID` — optional; enables WalletConnect. Injected wallets work without it.

## Runtime configuration (`public/config.js`)

Deployment-specific values are **not** baked into the build. `index.html` loads `/config.js` before the bundle; it sets `window._env_`:

```js
window._env_ = {
  WALLETCONNECT_PROJECT_ID: '',   // empty = WalletConnect disabled
  AAVE_API_URL: '',               // empty = build default, null = API disabled
  RPC_URLS: {                     // string or array per chain id; tried before the bundled public RPCs
    1: 'https://eth-mainnet.g.alchemy.com/v2/<key>',
    8453: ['https://base-mainnet.g.alchemy.com/v2/<key>', 'https://base.drpc.org']
  }
};
```

RPC priority per network: custom URL entered by the user in the RPC settings → `RPC_URLS` from `config.js` → bundled public endpoints (`src/config/chains.ts`). Any key may be omitted. The committed `public/config.js` holds empty defaults so the app works out of the box and the same `dist/` can be reused for IPFS (where `config.js` is simply empty).

## Self-host (Docker)

```bash
# 1. put your RPC keys / WalletConnect id into public/config.js (or point the volume at another file)
# 2. build and run; config.js is mounted read-only over the built one, nothing is baked into the image
docker compose up -d --build        # http://localhost:3003
```

To change RPCs later edit the mounted `config.js` and reload the page — no rebuild or restart needed.

## Project docs

- `docs/PLAN.md` — architecture, protocol notes (verified against the V4 contracts) and implementation stages
- `docs/prompts/` — per-stage implementation prompts
- `docs/reference/` — layout references kept from the cp0x boilerplate
- `docs/testing-fork.md` — testing transactions on an anvil fork (`scripts/fork-smoke.ts`)

## Links

- Website: [pi.cp0x.com](https://pi.cp0x.com/)
- Twitter: [@cp0xdotcom](https://x.com/cp0xdotcom)
- Telegram: [@cp0xdotcom](https://t.me/cp0xdotcom)

## Contributing

See [CONTRIBUTING](./CONTRIBUTING.md).
