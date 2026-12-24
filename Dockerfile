# 1) Abhängigkeiten bauen (better-sqlite3 braucht ggf. Compiler + Python)
FROM node:22-bookworm-slim AS deps
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

# 2) Schlankes Laufzeit-Image ohne Compiler
FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Railway: Volume unter /data einhängen (kein VOLUME-Befehl, den erlaubt Railway nicht)
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data TZ=Europe/Rome
EXPOSE 3000
CMD ["node", "server.js"]
