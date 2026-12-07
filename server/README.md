# 校園點餐系統後端（server）

NestJS 11 + TypeScript，需要 Node.js 24 以上。

## 安裝

```
npm ci
```

## 常用指令

- `npm run typecheck`：型別檢查
- `npm run build`：編譯到 `dist/`
- `npm test`：執行 Vitest（`src/**/*.test.ts` 與 `test/**/*.test.ts`）
- `npm start`：啟動已編譯的伺服器（預設埠 3000，可用 `PORT` 環境變數調整）
- `npm run migrate`：執行資料庫 migration（需先 build）

## 驗證

啟動後 `GET /health` 應回傳 `{"status":"ok"}`。錯誤一律回傳 JSON：`{ code, message, details? }`。
