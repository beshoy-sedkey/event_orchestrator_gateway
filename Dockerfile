# ── Stage 1: Builder ──────────────────────────────────────────────────────────
FROM node:20-alpine AS builder

WORKDIR /app

# Install dependencies first (layer-cached unless package.json changes)
# Using npm install because no package-lock.json exists yet.
# In a CI pipeline you would commit package-lock.json and switch back to npm ci.
COPY package.json ./
RUN npm install --ignore-scripts

# Copy source and compile TypeScript
COPY tsconfig*.json nest-cli.json ./
COPY src ./src
RUN npm run build

# Prune dev dependencies for a leaner production image
RUN npm prune --omit=dev

# ── Stage 2: Production runtime ───────────────────────────────────────────────
FROM node:20-alpine AS production

LABEL maintainer="event-gateway"
LABEL description="Resilient Event Orchestration Gateway"

# Security: run as non-root user
RUN addgroup -S appgroup && adduser -S appuser -G appgroup
WORKDIR /app

# Copy only what's needed to run
COPY --from=builder --chown=appuser:appgroup /app/dist ./dist
COPY --from=builder --chown=appuser:appgroup /app/node_modules ./node_modules
COPY --from=builder --chown=appuser:appgroup /app/package.json ./

USER appuser

EXPOSE 3000

# Graceful shutdown signal support
STOPSIGNAL SIGTERM

CMD ["node", "dist/main"]
