# Build from app/functions, for the shared package: docker build -f bot/snapshot-worker/Dockerfile .
FROM node:24-slim
WORKDIR /functions/bot/snapshot-worker
ENV NODE_ENV=production
COPY shared /functions/shared
COPY bot/snapshot-worker/package.json bot/snapshot-worker/package-lock.json bot/snapshot-worker/.npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev
COPY bot/snapshot-worker .
USER node
ENV PORT=8080
EXPOSE 8080
CMD ["node", "local.js"]
