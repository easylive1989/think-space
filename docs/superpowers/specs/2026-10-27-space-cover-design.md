# Space 封面圖片與編輯彈窗

## 需求

- 擁有者可以替 space 設定封面圖片（也可以移除，回到依 id 決定的顏色封面）。
- 書架上每個 space 下方原本的「改名／設為公開（隱藏）／刪除」改成只有「編輯」「刪除」。
- 「編輯」打開彈窗（跟「新增 space」同樣的樣式），裡面可以改名稱、公開或隱藏、封面圖片。

## 資料

- `SpaceRecord.coverFileId?: string`：封面用的檔案 id，沒有封面時不出現。
- SQLite：schema v10 在 `spaces` 加 `cover_file_id TEXT`。
- 圖片沿用畫布的檔案儲存（`POST /api/files` 上傳、`/api/files/:id/thumb|display` 讀取）。書架用 `thumb`（最長邊 400px），避免書架變慢。
- `PATCH /api/spaces/:id` 接受 `coverFileId: <檔案 id> | null`。id 必須是已上傳的檔案，不然回 400。

## 隱私

- 檔案只有在「公開且未刪除的 space 用它當封面」或「公開 space 的圖片元素用它」時訪客才拿得到；其他情況回應跟不存在的檔案一模一樣。
- 訪客的 space 清單本來就只有公開 space，所以隱藏 space 的 `coverFileId` 不會出現在任何訪客回應裡。
- e2e privacy 情境加上一個有封面的隱藏 space，檢查封面檔案的回應跟不存在的檔案一樣。

## Notion

- Spaces 資料庫加兩個欄位：`Cover`（檔案）、`Cover ID`（文字）。Notion schema 版本升到 3，舊的資料庫會自動補上欄位。
- 推送 space 時，有封面就上傳 display 版附在 `Cover`；沒有封面就清空。（space 很少變動，不另外記錄已上傳過哪個檔案。）
- 從 Notion 重建時，讀回 `Cover ID`；本機缺檔案時從 `Cover` 下載回來。檔案遺失時的自動補檔（file recovery）也會看 space 的封面。

## 介面

- 有封面的書：圖片填滿書封（`object-fit: cover`），書名改為只給螢幕閱讀器（連結名稱仍是書名），「公開／隱藏」標籤照舊。
- 編輯彈窗：
  - 名稱
  - 誰看得到（隱藏／公開）
  - 封面：預覽（目前封面、剛選的圖片，或顏色封面），「選擇圖片」「移除封面」。
  - 按「儲存」才上傳新圖片並一次送出所有變更；失敗時彈窗留著並顯示錯誤。
