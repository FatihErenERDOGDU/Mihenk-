FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY web/package*.json web/
RUN npm --prefix web ci
COPY web web
RUN npm --prefix web run build

FROM node:22-bookworm-slim
WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci
COPY server .
COPY --from=build /app/web/dist /app/web/dist
ENV NODE_ENV=production PORT=3000 MIHENK_WEB_DIST=/app/web/dist MIHENK_DB=/data/mihenk.db
VOLUME /data
EXPOSE 3000
CMD ["npx", "tsx", "src/index.ts"]
