# Dev-mode image for web-auth function. Build context: app/functions, for the shared package.
FROM node:24-slim

WORKDIR /functions/bot/web-auth
COPY shared /functions/shared
COPY bot/web-auth/package.json bot/web-auth/package-lock.json bot/web-auth/.npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci

COPY bot/web-auth .
EXPOSE 8080
CMD ["npm", "start"]
