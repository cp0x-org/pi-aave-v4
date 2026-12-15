import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tsconfigPaths from 'vite-tsconfig-paths';
import { resolve } from 'node:path';

export default defineConfig({
  root: resolve('uilint'),
  plugins: [react(), tsconfigPaths({ projects: [resolve('tsconfig.json')] })],
  build: { outDir: resolve('coverage/receipts'), emptyOutDir: true }
});
