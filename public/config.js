// Runtime configuration — loaded by index.html before the app bundle, NOT baked in at build time.
// Override it per deployment by mounting your own file over /app/dist/config.js (see docker-compose.yml).
// Every key is optional; a missing or empty value falls back to the build-time default.
window._env_ = {
  // WalletConnect Cloud project id (https://cloud.reown.com). Empty = WalletConnect disabled, injected/Safe wallets only.
  WALLETCONNECT_PROJECT_ID: '',

  // Aave V4 GraphQL API (history, top holders, activity, rewards). Empty = build default (https://api.v4.aave.com/graphql).
  // Set to null to disable the API entirely (those sections are hidden, everything else is read on-chain).
  AAVE_API_URL: '',

  // Optional same-origin history endpoint, for example '/aave-history/v1'. No fallback request unless configured.
  AAVE_HISTORY_URL: null,
  // RPC endpoints per chain id — a string or an array of URLs, e.g. keyed Alchemy/dRPC/QuickNode URLs.
  // They are tried BEFORE the bundled public RPCs (which stay as fallback); a custom RPC entered by the user in the UI comes first of all.
  RPC_URLS: {
    1: '',      // Ethereum
    43114: '',  // Avalanche
    8453: '',   // Base
    5042: ''    // Arc
  }
};
