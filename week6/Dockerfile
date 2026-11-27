FROM node:22.23.5-bookworm-slim

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY src/pi.mjs src/server.mjs ./src/

ENV NODE_ENV=production
USER node
EXPOSE 8080
CMD ["node", "src/server.mjs"]
