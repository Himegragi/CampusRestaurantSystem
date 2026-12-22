# 校園點餐系統映像：多階段建置（SDS §2.3，Node.js 24 LTS）。建置內容含前端，所以 build context 是儲存庫根目錄：
#   docker build -f server/Dockerfile .
# 使用 Debian 系的 slim 而非 alpine，避免 devDependencies 的原生套件在 musl 上安裝失敗。

# ---- 前端建置階段：編譯 web/ 到 web/dist ----
FROM node:24-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# ---- 建置階段：安裝全部相依套件並編譯 TypeScript 到 dist/ ----
FROM node:24-slim AS builder
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/tsconfig.json server/tsconfig.build.json ./
COPY server/src ./src
RUN npm run build

# ---- 執行階段：只含正式相依套件、dist/、migrations/ 與前端靜態檔 ----
FROM node:24-slim AS runtime
ENV NODE_ENV=production \
    PORT=3000
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
# migrator 以 dist/shared/ 的相對路徑 ../../migrations 找 SQL，所以兩者必須並排
COPY --from=builder /app/dist ./dist
COPY server/migrations ./migrations
# main.ts 預設從 ../public（即 /app/public）提供前端
COPY --from=web /web/dist ./public
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
