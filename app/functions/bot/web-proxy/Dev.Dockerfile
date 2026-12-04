# Dev-mode image for web-proxy function. Build context: app/functions, for the shared package.
FROM node:24-slim

WORKDIR /functions/bot/web-proxy
COPY shared /functions/shared
COPY bot/web-proxy/package.json bot/web-proxy/package-lock.json bot/web-proxy/.npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci

COPY bot/web-proxy .
EXPOSE 8080
CMD ["npm", "start"]
