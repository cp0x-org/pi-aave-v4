# Build stage: static Vite build. No RPC keys / WalletConnect id are needed here — they are provided at runtime
# via config.js (mounted over /app/dist/config.js, see docker-compose.yml).
FROM node:20-alpine AS builder

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@latest --activate

COPY pnpm-lock.yaml package.json ./
# The pi-ui design package is vendored as a local path: it must be in place before pnpm install.
COPY vendor/pi-ui ./vendor/pi-ui
RUN pnpm install --frozen-lockfile

COPY . .

RUN pnpm run build

# Runtime stage: static file server
FROM node:20-alpine

WORKDIR /app

RUN npm install -g serve

COPY --from=builder /app/dist ./dist

EXPOSE 4173

CMD ["serve", "-s", "dist", "-l", "4173"]
