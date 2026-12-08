# ProjectStore 量測（Issue #65，M5-01）

- 日期：2026-12-07
- 量測的 git SHA：`5d78645`（`src/main/services/project-store.ts` 未改動，與 main 相同）
- 環境：Linux 容器（Linux 6.18）、Node v22.23.5、4 核心 CPU、暫存目錄在 ext4（`/tmp`）。只量測一輪（單次執行），數字會因機器與磁碟而異；Windows 上的 fsync／防毒掃描成本未包含。
- 對象：真實的 `ProjectStore`（`src/main/services/project-store.ts`），建構於暫存目錄；沒有 mock Electron（此檔案不依賴 Electron）。

## 重現指令

```
npx vitest run --config vitest.bench.config.mts tests/bench/project-store.harness.ts --disableConsoleIntercept
```

（約 2 分鐘；設定檔 `vitest.bench.config.mts` 以 `--expose-gc` 執行，使堆積量測前能強制 GC。此 harness 不在一般 `vitest run` 範圍內。）

## 量測方法

- 固定資料：每個來源素材為接近真實的 4K HEVC 影片 metadata（含 `mediaInfo`），並在暫存目錄建立對應的空檔案；字幕 cue 為約 30 字的中文句子，直接寫入 manifest 後以新的 store `initialize()` 載入。
- 編輯：連續呼叫 `setSourceAudioVolume`（切換 90/100，每次都是真實變更），這是最小的編輯；因為 `mutate` 對整份狀態做 clone、`JSON.stringify` 比較、整份寫入，編輯成本與編輯內容無關，只與專案大小有關。字幕 cue 的 `setSubtitleCues` 會做時間線長度驗證，不易以合成資料餵入，故未使用。
- 「50 個 undo 快照後的堆積」：載入後先 GC 取 `heapUsed` 作基準，連續做 50 次編輯（undo 堆疊填到 `historyLimit = 50`），再 GC 後取 `heapUsed`，相減。
- 「未命名專案」每次編輯只寫 manifest 鏡像一個檔案。「具名專案」（`saveProjectAs` 之後）每次編輯寫 `.swproj` + manifest 鏡像 + 切換日誌（journal，內含兩檔的前後文字），共 3 次 `writeFile`；位元組數是以包住 `node:fs/promises` 的 `writeFile`／`readFile` 計數器取得（每次編輯平均，20 次）。
- 重新開啟：未命名專案為新 store 的 `initialize()`；具名專案為 `openProject(.swproj)`。

## 結果

### 未命名專案（只寫 manifest）與記憶體

| 來源數 | cue 數 | manifest 大小 MB | initialize 毫秒 | 堆積（基準）MB | 堆積（50 個 undo 後）MB | 增加 MB | 每次編輯 p50 毫秒 | 每次編輯 p95 毫秒 | 每次編輯寫入 KB |
| ------ | ------ | ---------------- | --------------- | -------------- | ----------------------- | ------- | ----------------- | ----------------- | --------------- |
| 100    | 0      | 0.16             | 3.9             | 11.2           | 18.5                    | 7.3     | 16.0              | 24.7              | 160             |
| 1,000  | 0      | 1.54             | 13.3            | 13.5           | 84.6                    | 71.1    | 69.9              | 121.0             | 1,578           |
| 10,000 | 0      | 15.40            | 342.4           | 32.6           | 742.6                   | 710.1   | 785.1             | 981.0             | 15,773          |
| 100    | 1,000  | 0.41             | 8.6             | 11.2           | 33.0                    | 21.7    | 23.0              | 40.1              | 417             |
| 100    | 10,000 | 2.71             | 25.7            | 15.5           | 167.9                   | 152.4   | 133.9             | 174.7             | 2,774           |

### 具名專案（.swproj + manifest + journal）

| 來源數 | cue 數 | 每次編輯 p50 毫秒 | 每次編輯 p95 毫秒 | 每次編輯寫入 MB | 寫檔次數 | 每次編輯讀取 MB | openProject 毫秒 |
| ------ | ------ | ----------------- | ----------------- | --------------- | -------- | --------------- | ---------------- |
| 100    | 0      | 51.8              | 67.7              | 1.00            | 3        | 0.31            | 53.4             |
| 1,000  | 0      | 274.4             | 296.9             | 9.90            | 3        | 3.08            | 187.8            |
| 10,000 | 0      | 2868.0            | 3080.8            | 98.91           | 3        | 30.81           | 1805.7           |
| 100    | 1,000  | 80.7              | 109.0             | 2.64            | 3        | 0.82            | 29.2             |
| 100    | 10,000 | 308.2             | 344.3             | 17.58           | 3        | 5.42            | 108.7            |

## 觀察

- 成本與專案大小幾乎成線性，且每次編輯都付全額：約每個來源素材 1.6 KB manifest、每個 cue 約 0.25 KB。
- 每次具名專案編輯的寫入量約為 manifest 的 6 倍（專案檔 + 鏡像 + journal 內含前後兩份文字），1,000 個素材時每次編輯寫 9.9 MB、10,000 個時約 99 MB。
- undo 堆疊是 50 份各自獨立的完整深拷貝，沒有共用結構：1,000 個素材約 71 MB、10,000 個素材約 710 MB（Electron main process）；1 萬條 cue 約 152 MB。

## 結論：有瓶頸（大型專案）；Issue #66（增量歷史 PoC）有必要

- 100 個素材以下：每次編輯 16–50 毫秒、增加 7 MB，無感，無瓶頸。
- 1,000 個素材：未命名 70 ms、具名 274 ms（p50），堆積增加約 71 MB；可感知但勉強可接受。
- 10,000 個素材或 1 萬條 cue：每次編輯 0.8–2.9 秒、每次寫 16–99 MB、undo 堆疊吃掉 150–710 MB，明顯是瓶頸。
- 因此若產品要支援 1k 以上素材的專案，#66 的增量歷史（例如 patch 或結構共用）與避免整份重寫是合理的；若實際專案多半 < 數百個素材，優先度較低。實際使用者專案規模：未確認。

## 未量測

- Windows 磁碟／防毒／NTFS 的寫入延遲（此處為 Linux ext4；寫入使用 `flush: true`，延遲與磁碟強相關），需實機。
- 真實的 `setSubtitleCues`、匯入（`addImportedAssets`）、`emitChanged` 差異計算在複雜編輯（時間線、插入、BGM）下的耗時；本次只量測最小編輯。
- renderer 端收到完整 `ProjectManifest`（IPC 結構化複製）的成本。
- 混合 1 萬素材 + 1 萬 cue 的組合、undo／redo 本身的耗時。
- 單次執行，未做多輪取變異量；Node 的 GC 時機會影響堆積數字（已在量測前強制兩次 GC）。

## 後續：ADR-0071 階段 1 之後（2026-12-08）

undo 歷史改為結構共用後，同樣的 fixture 下 50 層 undo 堆積在 1,000 素材由約 71 MB、10,000 素材由約 710 MB 降到約 0 MB（低於量測誤差）；10,000 素材的每次編輯 p50 由約 600 ms 降到約 480 ms（剩下的是整份寫檔與 `getProject()`／`emitChanged` 的 clone）。數字與方法見 `docs/adr/0071-incremental-project-history.md` 文末，重現指令：`npx vitest run --config vitest.bench.config.mts tests/bench/project-history-store.harness.ts --disableConsoleIntercept`。
