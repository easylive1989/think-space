# Think Space web

React + Excalidraw front end. It talks to the server in `../server` through `/api`.

## 開發方式

```bash
# 終端機 1：後端（repo 根目錄 .env 需有 OWNER_PASSWORD、SESSION_SECRET；本機 http 開發要加 COOKIE_SECURE=false）
npm run dev -w server
# 終端機 2：前端，http://localhost:5173（/api 會 proxy 到 http://localhost:8787，可用 API_TARGET 改）
npm run dev -w web
```

## 測試

```bash
npm test -w web          # 單元測試（vitest + jsdom）
npm run e2e -w web       # 端到端測試：自動 build、啟動全新資料庫的後端（不碰 R2）與 vite preview，用本機 Chrome 執行
npm run e2e -w web -- canvas   # 只跑一個情境
```

e2e 預設使用 `/Applications/Google Chrome.app`，其他位置請設 `CHROME_PATH`。
