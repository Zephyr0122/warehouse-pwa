# Apps Script 後端（測試版）

支援「倉庫管理」試算表 schema **1.1**。

## 工作表

- `Inventory`：品名、數量、倉庫、地點、位置、序號、備註、警戒值、最後更新時間、分類、序號管理方式
- `Logs`：時間、類型、品名、變動數量、結餘、異動者、備註、使用地點、序號、倉庫、地點、位置、分類、交易ID
- `TempScan`：接收時間、掃描內容、狀態、掃描ID
- `Transactions`：交易ID、建立時間、狀態、異動者、項目數、結果、備註
- `Meta`：key、value，`schemaVersion=1.1`

## API

- `GET ?action=health`：健康檢查與 schema 版本
- `GET ?action=getInventory`：讀取庫存
- `GET ?action=getLogs&limit=100`：讀取最近 Logs，上限 500
- `GET ?action=getTempScans`：取得 pending 掃描並標記 consumed
- `POST action=batchUpdate`：批次入庫、出庫、盤點
  - 必填：`batchData`（JSON array）
  - 建議：`transactionId`（UUID；重送同一 ID 不會重複扣庫存）
  - 選填：`modifier`、`customDate`
  - 每筆欄位：`type`（IN/OUT/SET）、`name`、`qty`、`warehouse`、`location`、`position`、`barcode`、`note`、`minStock`、`category`、`serialMode`
  - `SET` 可盤點為 0；同批次多筆會依序計算
- 外部掃描：POST 純文字或 JSON `{ "barcode": "..." }`，寫入 TempScan pending；相同 pending 內容會去重，7 天後標記 expired

## 部署

目前部署的後端原始碼尚未從綁定式 Apps Script 專案匯出；本目錄是以既有後端為基礎、支援 schema 1.1 的測試版原始碼。部署前請先備份試算表，並在測試部署驗證，不要直接覆蓋正式版。

1. 開啟「倉庫管理」試算表 → 擴充功能 → Apps Script。
2. 先備份現有 `Code.gs` 與 `appsscript.json`。
3. 將本目錄的 `Code.gs`、`appsscript.json` 貼入專案。
4. 執行一次 `setup()`，確認工作表與表頭。
5. 部署 → 管理部署作業 → 編輯 → 新版本。
6. 用 `?action=health` 確認回傳 `schemaVersion: "1.1"`。
7. 測試入庫、出庫、盤點歸零、重送同一 `transactionId`、外部掃描與 `getTempScans`。

## 選用 Script Properties

- `SPREADSHEET_ID`：非綁定式專案時指定試算表
- `API_TOKEN`：設定後 API 必須帶 `token` 參數
- `SCAN_TOKEN`：設定後外部掃描必須帶 `token` 參數

正式版啟用 token 前，前端與掃描裝置必須同步修改，否則會被拒絕。

## 自動部署（測試版）

已完成一次 clasp 授權並開啟 Apps Script API 後，執行：

```bash
npm run deploy:backend -- "版本說明"
```

會推送 `appscript/Code.gs` 到測試版綁定專案，沿用原部署網址發布新版本，並檢查 health。正式版不要使用此腳本。
