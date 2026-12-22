# 校園點餐系統後端映像：多階段建置（SDS §2.3，Node.js 24 LTS）。
# 使用 Debian 系的 slim 而非 alpine，避免 devDependencies 的原生套件在 musl 上安裝失敗。

# ---- 建置階段：安裝全部相依套件並編譯 TypeScript 到 dist/ ----
FROM node:24-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# ---- 執行階段：只含正式相依套件、dist/ 與 migrations/ ----
FROM node:24-slim AS runtime
ENV NODE_ENV=production \
    PORT=3000
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
# migrator 以 dist/shared/ 的相對路徑 ../../migrations 找 SQL，所以兩者必須並排
COPY --from=builder /app/dist ./dist
COPY migrations ./migrations
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
