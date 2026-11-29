# ============================================================================
# Veyra web image (Next.js standalone output)
#
#   docker build -t veyra-web .
#   docker run --rm -p 3000:3000 --env-file .env.local veyra-web
#
# The capture pipeline needs a real browser. This image installs Chromium's
# runtime libraries and the bundled @sparticuz/chromium binary is fetched at
# install time, so scans and isolated previews work inside the container.
# ============================================================================
FROM node:22-bookworm-slim AS deps
WORKDIR /app
# Native build tools for sharp/pngjs prebuilds when a platform has no binary.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:22-bookworm-slim AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
ENV VEYRA_OUTPUT_STANDALONE=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Documentation is read from disk at request time, so it must ship in the image.
RUN npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# Chromium runtime dependencies (real NSS/NSPR — never stub libraries here).
RUN apt-get update && apt-get install -y --no-install-recommends \
    libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 \
    libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 \
    libpango-1.0-0 libcairo2 libasound2 libatspi2.0-0 libx11-6 libxcb1 \
    libxext6 libxi6 libxtst6 fonts-liberation fonts-dejavu-core \
    ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*

RUN groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs --shell /usr/sbin/nologin veyra

# Standalone server, static assets, public files and the markdown documents
# served by /docs (read through an allowlist in src/lib/docs.ts).
COPY --from=builder --chown=veyra:nodejs /app/.next/standalone ./
COPY --from=builder --chown=veyra:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=veyra:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=veyra:nodejs /app/package.json ./package.json
COPY --from=builder --chown=veyra:nodejs /app/*.md ./
COPY --from=builder --chown=veyra:nodejs /app/supabase ./supabase
COPY --from=builder --chown=veyra:nodejs /app/scripts ./scripts
COPY --from=builder --chown=veyra:nodejs /app/workers ./workers

# Captures, previews and exports are written here. Mount a volume in production.
RUN mkdir -p /app/.data && chown -R veyra:nodejs /app/.data
VOLUME ["/app/.data"]
ENV VEYRA_STORAGE_DIR=/app/.data/storage
ENV VEYRA_DATA_FILE=/app/.data/veyra.json

USER veyra
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini","--"]
CMD ["node", "server.js"]
