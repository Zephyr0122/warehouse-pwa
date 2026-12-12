# 3D 視覺化倉庫層架庫存管理系統（測試版）

React 18 + Vite + Tailwind CSS 3 前端，後端為 Google Apps Script，資料存放在 Google 試算表（schema 1.1）。

## 開發

需要 Node.js 22（或相容的 LTS）。

```bash
npm ci
npm run dev
npm test
npm run build
npm run preview
```

API 網址預設使用目前的測試 Apps Script 部署；需要覆寫時，複製 `.env.example` 為 `.env` 並設定 `VITE_API_URL`。注意：Vite 環境變數會被打包進前端，不要放密鑰。

## 專案結構

- `src/App.jsx`：主應用程式
- `src/components/Warehouse3DViewer.jsx`：Three.js 3D 檢視器（lazy load）
- `src/components/Scanner.jsx`：相機掃描（lazy load）
- `src/components/TagEditor.jsx`：分類標籤輸入器
- `src/api.js`、`src/config.js`、`src/utils.js`：API、設定與純函式
- `appscript/`：Apps Script 後端原始碼與部署說明
- `public/manifest.json`、`public/service-worker.js`、`public/icon.png`：PWA 資產

## GitHub Pages 部署切換（重要）

目前 GitHub Pages 從 `main` 根目錄部署舊版單檔 `index.html`。本分支的根目錄 `index.html` 已改為 Vite 入口，**不能**再用舊方式直接部署。

合併本分支到 `main` 前，必須先在 GitHub repo：

1. 進入 **Settings → Pages**。
2. 將 **Build and deployment → Source** 改為 **GitHub Actions**。
3. 再合併到 `main`，`.github/workflows/pages.yml` 會執行 `npm ci`、`npm test`、`npm run build`，並用 `actions/deploy-pages` 發佈 `dist/`。

若未先切換 Source 就合併，舊 Pages 部署會嘗試直接提供 Vite 入口頁，網站將無法正常載入。Pull Request 只會跑測試與建置，不會部署。

## PWA

- Service Worker 只在 production build 註冊。
- 導覽請求採 network-first，離線時回退快取的首頁。
- 同源靜態資源採 stale-while-revalidate。
- 跨網域 Apps Script API 不進快取，避免庫存資料被舊快取遮蔽。
- 偵測到新版時會提示重新整理，不會自動無限 reload。
