FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends util-linux \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY perpdex/package.json perpdex/package-lock.json ./perpdex/
RUN npm ci --prefix perpdex --omit=dev

COPY perpdex/backend ./perpdex/backend
COPY perpdex/shared ./perpdex/shared

COPY scripts/oracle-publisher.mjs ./scripts/
COPY scripts/auto-market-maker.mjs ./scripts/
COPY cloud/start.mjs ./cloud/

ENV NODE_ENV=production
ENV PORT=8080

EXPOSE 8080

CMD ["flock", "-F", "-w", "60", "/data/qmswap-cloud.lock", "node", "cloud/start.mjs"]