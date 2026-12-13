import { defineUilintConfig } from '@uilint/cli';

export default defineUilintConfig({
  layout: {
    distDir: './coverage/receipts',
    build: 'pnpm exec vite build --config uilint/vite.config.mts',
    server: { host: '127.0.0.1', port: 4362 },
    viewports: { phone: { width: 360, height: 640 }, laptop: { width: 1366, height: 768 } },
    scenarios: { receipts: { module: './uilint/receipts.ts', viewports: ['phone', 'laptop'] } }
  }
});
