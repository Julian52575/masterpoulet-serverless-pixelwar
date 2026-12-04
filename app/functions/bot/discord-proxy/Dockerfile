# Build from app/functions, for the shared package: docker build -f bot/discord-proxy/Dockerfile .
FROM node:24-slim
WORKDIR /functions/bot/discord-proxy
ENV NODE_ENV=production
COPY shared /functions/shared
COPY bot/discord-proxy/package.json bot/discord-proxy/package-lock.json bot/discord-proxy/.npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev
COPY bot/discord-proxy .
USER node
ENV PORT=8080
EXPOSE 8080
CMD ["node", "local.js"]
