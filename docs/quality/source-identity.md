# 素材身分檢查成本與 fail-closed 策略（Issue #67，M5-03）

- 日期：2026-12-08
- 基準：`2d21c0a`；改動檔案 `src/main/services/protected-output-path.ts`
- 環境：Linux 容器、Node 22、4 核心、暫存目錄在 ext4。單機單次執行（每格 7 次取 p50），**只有 Linux 數字**；NTFS、UNC、防毒、慢速磁碟未量測。

## 檢查在做什麼

`assertOutputPathNotProtected(outputPath, protectedPaths)`（`protected-output-path.ts`）：對輸出路徑與每個受保護路徑各做 `realpath` + `stat`（`identify`），以 `dev/ino`（硬連結、符號連結、junction）或正規化路徑判斷是否同一檔案，是就丟錯並阻擋。受保護路徑 = 專案所有素材（含被排除者）與所有配樂（`protectedProjectPaths`）。

呼叫點：`project-store.ts` 的 `persistProject`（具名專案**每一次**編輯／undo／redo 都會先檢查，約第 2313-2320 行）、`saveProjectAs`、`readProjectFile`（開啟），以及輸出（`concat-render.ts`、`thumbnail-render.ts`）。因此它是 #65 所量到「具名專案每次編輯」成本的一部分。

原本的迴圈對受保護路徑逐一 `await identify(...)`，檔案越多越慢；檔案不存在時還會往上層目錄遞迴多做幾次系統呼叫。

## 改動

單一函式、沒有新相依、沒有快取：受保護路徑以每批 16 個（`IDENTITY_CONCURRENCY`）並行解析身分，每批解析完後**依原順序**比對。結果：

- 第一個衝突的項目（以及錯誤訊息裡的標籤）與原本逐一掃描完全相同，不論衝突落在哪一批。
- `identify` 對不是「不存在」的錯誤（`EACCES`、`EPERM`、`ELOOP` 等）不丟錯，記下錯誤碼，再退回只比對路徑字串；輸出影片與縮圖另加 fail-closed（見下方「發現」）。
- 空路徑仍略過；輸出路徑仍先解析一次；檢查僅比較、不寫入，不放寬任何覆寫保護。
- 保留批次邊界的提早結束：前面批次已有衝突時，後面批次不會再做系統呼叫。

## 量測（`tests/bench/source-identity.harness.ts`）

重現：`npx vitest run --config vitest.bench.config.mts tests/bench/source-identity.harness.ts --disableConsoleIntercept`

| 素材數 | 檔案狀態           | 改動前 p50 ms | 改動後 p50 ms | 加速      |
| ------ | ------------------ | ------------- | ------------- | --------- |
| 1,000  | 存在               | 87.0          | 58.5          | 約 1.5 倍 |
| 1,000  | 不存在（離線素材） | 137.5         | 79.5          | 約 1.7 倍 |
| 10,000 | 存在               | 937.2         | 488.2         | 約 1.9 倍 |
| 10,000 | 不存在（離線素材） | 1,746.0       | 839.8         | 約 2.1 倍 |

說明：Node 的檔案系統呼叫跑在 libuv 執行緒池（預設 4 條），所以在本機並行度超過 4 之後收益有限；加速上限約 2 倍符合預期。Windows 的 `stat`／`realpath` 延遲主要在 I/O 與防毒，並行的收益可能更大，也可能被防毒序列化而更小：**未知，需實機**。

雖然變快，10,000 個素材每次具名編輯仍多出約 0.5–0.8 秒的身分檢查，與 #65 的 2.9 秒同量級。真正的解法是不要每次編輯都全部重查，見下節。

## 索引（快取）：這次沒有實作，只記錄失效條件

每次具名編輯都重查全部素材，是因為編輯之間素材路徑與檔案系統都可能變動。若要改成「只在需要時重查」，需要同時滿足：

1. 索引的鍵 = 素材 `sourcePath` 字串；值 = `{ key(realpath), dev, ino }`。只用於「檔案已存在」的項目；不存在或解析出錯的項目不進索引（維持 fail-closed 的路徑比對）。
2. 失效條件（任一發生就丟掉該筆，下次重查）：該素材路徑被改（重新連結、重新匯入）；專案切換／開啟／另存（`generation` 改變）；`refreshAssetMetadata` 偵測到 `sizeBytes`、`fileModifiedAt` 或 `sourceFileVersion` 改變；任何輸出前（`concat-render.ts` 的檢查，輸出是最後一道防線，**不可**用索引）；使用者按「重新檢查素材」類操作；索引存在超過固定時間（例如 60 秒）。
3. 為什麼不安全地放在 `persistProject`：素材可能在兩次編輯之間被外部換成指向輸出檔的硬連結或符號連結（`tests/source-identity.test.ts` 有此情境），索引會讓這個變化在失效前不被偵測，等於放寬覆寫保護。因此建議索引只用於「素材集合沒變時，具名自動儲存的路徑」，且 `saveProjectAs` 與輸出永遠做完整檢查；是否接受這個權衡需要產品決定。
4. 更便宜的替代（不需索引）：具名自動儲存只會寫 `.swproj` 與內部鏡像，輸出路徑本身在 `openProject`／`saveProjectAs` 時已檢查過；`persistProject` 重查的是「同一個已通過檢查的路徑」對「目前素材集合」。可以只對**自上次檢查後新增或路徑改變的素材**做檢查（以素材 id＋路徑為鍵）。這與索引同樣要處理上面第 3 點的替換風險，所以仍屬待決。

## 測試（`tests/source-identity.test.ts`，列於整合測試清單）

在 Linux 可測、且已通過：

- 多個衝突時回報**原順序的第一個**（跨 16 個批次邊界，素材 20 與 41 同時衝突，必須回報 20）。
- 衝突在長清單（37 筆）最後一筆仍會被擋；乾淨長清單通過。
- 空路徑略過。
- 不同資料夾的同名檔案不會誤判；同一檔案會被擋。
- 硬連結、符號連結指向素材（含長清單中段）會被擋。
- 外部替換：只改大小／mtime 不會誤擋；素材被換成指向輸出檔的硬連結（新 inode）會被擋；換回無關檔案又通過（證明沒有快取）。
- 缺檔：不丟錯；輸出與缺檔素材同路徑仍被擋。
- 權限拒絕（`chmod 000` 資料夾）：`realpath` 回 `EACCES`。專案檔仍退回路徑比對；輸出影片／縮圖在輸出檔已存在時阻擋。此測試在以 root 執行時自動略過（容器就是 root）；另以 symlink 迴圈（`ELOOP`，root 也會失敗）在容器內驗證同一條 fail-closed 路徑。CI 的 Windows 上 `chmod` 無意義，該案例不執行。
- 既有 `tests/protected-output-path.test.ts`、`tests/concat-output-protection.test.ts` 不改仍通過。

## 發現（需要你決定，未改動）

- **權限被拒時的 fail-closed（2026-12-08 依產品決定修改）。** 輸出影片與縮圖（`concat-render.ts`、`thumbnail-render.ts`）傳入 `{ failClosed: true }`：輸出檔已存在（或無法判斷是否存在）且任一受保護路徑解析失敗時，阻擋並提示「恢復讀取權限，或改用尚不存在的新檔名」。
  - 不存在的輸出檔不可能是既有檔案的別名，所以新檔名一律放行。
  - 專案檔（開啟、另存、每次具名存檔）**不**套用：`.swproj` 一定已存在，套用會讓「某個素材資料夾暫時無權限」時整個專案打不開也存不了；而專案檔以暫存檔加 rename 取代，rename 只替換目錄項目，不會經由硬連結或符號連結寫進素材內容。

## 需要 Windows 實機的部分

- UNC 路徑（`\\server\share`）、網路磁碟延遲、`realpath` 在 UNC 的行為。
- NTFS junction／reparse point、NTFS 硬連結、大小寫差異（`comparableKey` 在 Windows 轉小寫）。
- HDD／網路磁碟／防毒下，並行 16 的實際效益與是否出現 `EMFILE` 或逾時；是否需要把並行數降到 8。
- 在 Windows 重做 #65 的具名專案編輯量測，確認身分檢查占總耗時的比例。

以上在 `tests/source-identity.test.ts` 以 `it.todo` 標記。
