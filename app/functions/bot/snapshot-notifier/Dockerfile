# Build from app/functions, for the shared package: docker build -f bot/snapshot-notifier/Dockerfile .
FROM node:24-slim
WORKDIR /functions/bot/snapshot-notifier
ENV NODE_ENV=production
COPY shared /functions/shared
COPY bot/snapshot-notifier/package.json bot/snapshot-notifier/package-lock.json bot/snapshot-notifier/.npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev
COPY bot/snapshot-notifier .
USER node
ENV PORT=8080
EXPOSE 8080
CMD ["node", "local.js"]
