# Dev-mode image for draw-pixel function. Build context: app/functions, for the shared package.
FROM node:24-slim

WORKDIR /functions/bot/draw-pixel
COPY shared /functions/shared
COPY bot/draw-pixel/package.json bot/draw-pixel/package-lock.json bot/draw-pixel/.npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci

COPY bot/draw-pixel .
EXPOSE 8080
CMD ["npm", "start"]
