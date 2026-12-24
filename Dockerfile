FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
# Railway: Volume unter /data einhängen (kein VOLUME-Befehl, den erlaubt Railway nicht)
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data TZ=Europe/Rome
EXPOSE 3000
CMD ["node", "server.js"]
