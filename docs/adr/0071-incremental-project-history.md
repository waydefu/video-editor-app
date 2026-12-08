# ADR-0071：專案增量歷史與儲存方式評估

日期：2026-12-07
狀態：階段 1 已實作（2026-12-08，見文末「階段 1 實作紀錄」）；階段 2、3 仍為 Proposed。不改專案檔格式
對應 issue：#66（M5-02）；前置量測見 `docs/quality/project-store.md`（#65）

## 結論

1. **先做「undo 歷史結構共用」（階段 1）。** 只改記憶體內的快照方式，不碰磁碟格式與寫入流程，所以 ADR-0069 的 journal／原子寫入保證完全不變。PoC 顯示 10,000 個素材的 50 層 undo 從約 550 MB 降到約 4 MB 以下。
2. **寫入量（每次編輯重寫整份 manifest）是第二個問題，先不動格式。** 階段 2 只在階段 1 之後仍有瓶頸、且有真實大專案證據時才做：優先「拆出大型 AI 欄位／sources 為旁檔」，不是 SQLite。
3. **SQLite 不建議。** 它換掉整個持久層與 ADR-0069 的所有保證，風險最大，且本專案的瓶頸（歷史記憶體、整份重寫）用較小的手段就能解掉。
4. 以上全是為 1,000 個素材以上的專案準備。**真實使用者專案大小：未知。** 若多數專案少於數百個素材，連階段 1 都可以延後。

## 背景：現況（皆為程式碼事實，`src/main/services/project-store.ts`）

- 歷史是兩個「完整 manifest 深拷貝」的陣列：`undoStack`、`redoStack`，上限 `historyLimit = 50`（第 699-701 行）。
- 每次編輯走 `mutate`（第 2202-2241 行）：`clone(this.current)` 兩次（`previous`、`next`，第 2217-2218 行）、對兩者做 `JSON.stringify` 比較判斷有無變更（第 2224 行）、`persistProject` 寫檔，成功後把 `previous` 推入 `undoStack`（第 2231 行）。所以每層 undo 都是一份完整、互不共用的副本。
- `getProject()` 也是整份 `clone`（第 799-801 行），`mutate` 結尾與 `emitChanged` 前後各呼叫；`emitChanged` 對每個區段再用 `JSON.stringify` 比較（第 2092 行起）。
- 寫檔：`persistProject`（第 2313-2323 行）→ `writeJsonFilesTogether`（第 2390 行起）。這一層另外讀回每個目標的舊內容（`readTextIfExists`），具名專案（`writes.length > 1`）還會先寫 `project-switch-journal.json`（內含各檔「前／後」全文），再依序寫 `.swproj` 與 manifest 鏡像，最後刪除 journal（刪除即 commit point）。每個檔案用 `writeTextFile`：`wx` 寫 partial ＋ `flush: true` ＋ `finalizePartialOutput`（第 2455-2465 行）。
- `rebaseHistory`（第 2235 行，由 `refreshAssetMetadata` 使用，約第 1069 行）會**就地修改**歷史快照內的資料。任何共用結構的做法都必須改成 copy-on-write，否則會一併改到目前狀態或其他層。
- 專案內已有的「一致性」機制是**交易 journal**（回到上一個一致狀態），不是編輯歷史；兩者不要混為一談。ADR-0069 的建議是沿用這個 journal，不新增另一套。
- 專案沒有任何 SQLite 相依（`package.json` 無 `better-sqlite3`；Electron 45 / Node 22 的 `node:sqlite` 是否可用於打包版：未確認）。

## 量測

#65（真實 `ProjectStore`，`docs/quality/project-store.md`，Linux 容器）：

| 規模        | 每次編輯 p50（未命名／具名） | 每次編輯寫入（具名） | 50 層 undo 堆積增加 |
| ----------- | ---------------------------- | -------------------- | ------------------- |
| 100 素材    | 16 ms／52 ms                 | 1.0 MB               | 7 MB                |
| 1,000 素材  | 70 ms／274 ms                | 9.9 MB               | 71 MB               |
| 10,000 素材 | 785 ms／2,868 ms             | 98.9 MB              | 710 MB              |

本 ADR 的 PoC（`tests/bench/project-history.harness.ts`，不在預設 `vitest run`，以 `vitest.bench.config.mts` 執行）：用與 #65 相同的素材 fixture 組出 manifest，在記憶體內模擬三種歷史策略，各做 50 次編輯，不寫磁碟。**以下為 Linux 容器單次量測（Node 22，`--expose-gc`），Windows 與真實 Electron main process 的數字未量測**；manifest 此處為 1.25 / 12.5 MB（略小於 #65，因為未經 store 正規化補欄位），所以絕對值與 #65 略有差異，趨勢相同。

- A（現況）：每次編輯深拷貝整份 manifest 放進 undo。
- B（結構共用）：每次編輯產生新的 manifest，沒變的物件直接共用；「有無變更」改用頂層欄位的參考比較。
- C（反向 patch）：undo 只存 `{path, 舊值}`。

| 素材數 | 編輯類型         | A：50 層 undo 增加 MB | B：增加 MB | C：增加 MB | A：每次整份寫入 KB | 只寫變動記錄 KB | A：clone＋比較 ms | B：參考比較 ms |
| ------ | ---------------- | --------------------- | ---------- | ---------- | ------------------ | --------------- | ----------------- | -------------- |
| 1,000  | 頂層欄位（音量） | 55.4                  | 0.03       | 0.01       | 1,278              | 0.06            | 10.4              | 0.002          |
| 1,000  | 單一素材屬性     | 55.4                  | 0.43       | 0.07       | 1,278              | 1.01            | 12.1              | 0.002          |
| 10,000 | 頂層欄位（音量） | 552.6                 | 0.02       | 0.00       | 12,765             | 0.06            | 153.7             | 0.002          |
| 10,000 | 單一素材屬性     | 551.6                 | 3.84       | 0.06       | 12,765             | 1.01            | 141.6             | 0.009          |

解讀：

- 歷史記憶體與「整份複製／比較」的 CPU 成本，結構共用幾乎可降到零（編輯一個素材只多一個素材物件＋一個 10,000 個指標的陣列，約 80 KB／層）。
- 「只寫變動記錄」的欄位只是**位元組數的下限估算**（序列化該筆 patch），不含 journal、fsync 與讀回，不能直接當成實際耗時。
- B 的 `shared.sources` 在每次改單一素材時要複製陣列（O(n) 指標），這是它在「單一素材屬性」那列比 C 大的原因。若改用 chunked／樹狀的持久陣列可再降低，但目前不值得。
- 沒有量測的部分：`emitChanged` 的區段比較與 `getProject()` 的 IPC 結構化複製；#67 另外指出具名專案的每次寫入前還有逐一素材的 `realpath`／`stat` 身分檢查（`protected-output-path.ts`），那是 #65 具名專案耗時的一部分，與歷史儲存方式無關，由 #67 處理。

## 五個候選的比較

| 候選                                                                                                | undo 記憶體                                               | 每次編輯寫入量                                                   | 崩潰一致性（對照 ADR-0069）                                                                                                                             | 遷移風險                                                                                         | 工作量                               |
| --------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------ |
| 1. 結構共用（階段 1）                                                                               | 約 0（見上表）                                            | 不變（整份重寫）                                                 | 不變：持久化路徑完全沒動                                                                                                                                | 低：不改檔案格式；風險在「就地修改」處（`rebaseHistory`、各 mutator）                            | 中：mutator 要改成不可變寫法或包一層 |
| 2. 命令歷史（command history，存「操作」而非狀態）                                                  | 小，但每個命令都要有可逆的 undo                           | 不變，除非另外配合 delta                                         | 不變；但「重播命令」要求命令純函式且不依賴時間／檔案系統，目前 `mutate` 有 ~60 個 mutator，且有 `updatedAt`、`demoteStaleConfirmedCues` 這類隱含副作用  | 中高：每個命令的反向操作都可能出錯，錯了會悄悄丟資料                                             | 高：逐一改寫所有 mutator，測試面最大 |
| 3. Delta（增量寫入，例如 append-only 變動記錄＋定期快照）                                           | 可搭配反向 patch（C）降到約 0                             | 約 0.06–1 KB 加 journal（估算）                                  | **需要重新設計**：commit point 現在是「刪除 journal」與 rename；新增日誌檔要定義尾端截斷、重播、與 `.swproj` 單檔可攜性（使用者會複製／分享 `.swproj`） | 高：改變 `.swproj` 的語意（單一自足檔案），舊版開啟新檔、備份、雲端同步都受影響                  | 高                                   |
| 4. 拆出大型 AI 欄位（`aiPublishAssets`、`musicSuggestionResult`、`introAnalysisResult` 等拆成旁檔） | 對這些欄位為 0（歷史可只存參考）；對 sources 沒幫助       | 只對「AI 欄位大」的專案有效；sources／cue 為主的大專案幾乎沒改善 | 多檔寫入要納入同一個 journal（`writeJsonFilesTogether` 已支援多檔，上限 3 檔的檢查與復原邏輯要改）                                                      | 中：需要格式版本與 `migrateProject`；`.swproj` 不再自足                                          | 中                                   |
| 5. SQLite                                                                                           | 可以只載入需要的列，但 undo 仍需另行設計（結論同 1 或 2） | 低（交易內只寫變動的列）                                         | 由 SQLite（WAL／交易）提供，但**取代**而非沿用 ADR-0069 的 journal／原子 rename／損毀檔保存；Windows 上防毒與網路磁碟行為：未知                         | 最高：全新格式、原生模組（`better-sqlite3`）要隨 Electron 45 打包，或 `node:sqlite` 可用性未確認 | 最高                                 |

「大型 AI 欄位」的實際大小：#65 的 fixture 沒有 AI 欄位，所以**這一欄的效益未量測**。這也是為什麼它排在階段 2 之後，而且需要真實專案樣本。

## 建議：分階段

- **階段 0（立即、不改行為）**：把本 ADR 的 PoC 保留為回歸基準；之後任何歷史改動都用同一個 harness 對照。
- **階段 1（建議先做）：undo 歷史改為結構共用。**
  - 只換 `undoStack`／`redoStack` 的內容表示，並讓 `mutate` 的「是否有變更」改成參考比較（取代兩次 `structuredClone`＋兩次 `JSON.stringify`）。
  - 前提：所有 mutator 改成不可變更新（或在 `mutate` 內用 copy-on-write proxy）；`rebaseHistory` 改成回傳新物件。
  - 驗收：現有 project-store 測試全過；新增「undo／redo 後內容與現況逐位元相同」與「歷史快照不被後續編輯污染」的測試；PoC 在 10,000 素材的 50 層 undo 增加 < 20 MB。
  - 不需要遷移，可隨時回退。
- **階段 2（有條件）：降低每次編輯的寫入量。**
  - 觸發條件：階段 1 之後，真實大專案（待收集）的具名專案編輯仍 > 數百毫秒，且確認是寫入而不是 #67 的身分檢查。
  - 先做旁檔拆分（候選 4），沿用 `writeJsonFilesTogether` 的 journal，不新增第二套機制；先量測真實 AI 欄位的大小再決定。
  - 候選 3（delta）只在旁檔拆分仍不夠時才考慮，且必須先寫新的 ADR 定義日誌與 `.swproj` 可攜性。
- **階段 3（不排程）：SQLite。** 只在專案穩定超過約 10,000 個素材、且階段 1、2 都不夠時重新評估，並需要 Windows 實機驗證（NTFS、防毒、網路磁碟）。

## 會改變這個決定的因素

- **真實專案大小**（素材數、cue 數、AI 欄位大小）：目前未知。若 95% 專案少於 300 個素材，階段 1 也可延後；若常有 5,000 個以上，階段 2 的優先度提高。
- **Windows 實測**：本文數字是 Linux ext4；Windows 的 `flush: true`、防毒掃描與 NTFS 會讓「每次寫 10–100 MB」更慢，可能把階段 2 提前。需實機量測。
- **#67 的結果**：如果具名專案的主要成本其實是逐素材身分檢查，階段 2 的必要性會下降。
- **產品是否要支援 `.swproj` 單檔分享**：若要求單檔自足，候選 3、4、5 的成本都會上升。
- **undo 層數需求**：若要求超過 50 層或「跨工作階段 undo」，候選 3 或 5 才有意義；目前沒有這個需求的證據。

## 未決事項

- Electron main process 內真實 `ProjectStore` 套用階段 1 後的堆積與耗時（PoC 是模擬，不含 `getProject()` 的 IPC 複製與 `emitChanged`）。
- `getProject()` 每次整份 `clone` 的成本與是否可共用（renderer 端 IPC 結構化複製另計）。
- 結構共用下，`Object.freeze` 或型別層級的 `readonly` 是否值得加入以防止就地修改。

## 階段 1 實作紀錄（2026-12-08）

已實作，程式在 `src/main/services/project-store.ts`（`mutate`、`restoreHistory`）與新模組 `src/main/services/structural-share.ts`。實作與原建議的差異：**不需要把約 45 個 mutator 改成不可變寫法。** `mutate` 仍給 mutator 一份完整可變副本（`clone(this.current)`），mutator 跑完後由純函式 `shareUnchanged(draft, previous)` 把與舊狀態深度相等的子樹換回舊的參考。

- 不變式：`this.current` 與歷史快照一經存入就不再被修改。已檢查 `project-store.ts`：`this.current` 只會被整個指派取代；`getProject()`、`getAsset()`、`emitChanged`（事件與每個 listener 各拿一份 `clone`）都回傳副本，外部無法碰到儲存中的物件，所以不變式成立，沒有需要修正的地方。
- `mutate`：不再 clone 兩次與 `JSON.stringify` 兩次；改為 clone 一次、`shareUnchanged`，結果 `=== this.current` 即「無變更」（不寫檔、不進歷史）。舊的 `this.current` 直接推入 `undoStack`，不複製。
- `restoreHistory`：不再 clone；還原時用淺層 `{ ...snapshot, updatedAt }`。
- `rebaseHistory`（`patchSourceTechnical`）改為 copy-on-write：每個快照取淺層草稿（自己的根物件與 `sources` 陣列），回呼只能重新指派根欄位或替換 `sources` 的元素，結果再經 `shareUnchanged` 還原共用。原本想「clone 後再比較」，但 50 層各 clone 一次讓 10,000 素材的每次 probe patch 從約 600 ms 變成約 5,500 ms，所以改用淺層草稿；測試用 deep-freeze 的快照強制「不得就地修改巢狀物件」。
- 相等語意（與舊的 `JSON.stringify` 比較的差異）：值為 `undefined` 的欄位視為不存在（同 JSON）；**欄位順序不同視為相同**（舊做法會視為有變更）；`0` 與 `-0` 相等、`NaN` 與 `NaN` 相等；`NaN` 與 `null`（JSON 同為 null）視為不同（偏保守，只多一筆歷史）；只遞迴純物件與陣列。元素皆為有唯一字串 `id` 的物件之陣列依 `id` 對應（重排／插入／刪除仍共用元素），其餘依索引。
- 持久化格式、寫檔路徑、journal、原子寫入完全沒動（ADR-0069 保證不變）。
- 測試：`tests/structural-share.test.ts`、`tests/project-store-history-sharing.test.ts`（undo/redo 逐位元相等、deep-freeze 快照不被污染、rebase 不外洩、無變更不寫檔不進歷史）。

### 真實 `ProjectStore` 量測（Linux 容器，Node 22，單次，`--expose-gc`）

重現：`npx vitest run --config vitest.bench.config.mts tests/bench/project-history-store.harness.ts --disableConsoleIntercept`。未命名專案、與 #65 相同的素材 fixture（無 cue）；「前」是以同一 harness 對 `33df91c` 的 `project-store.ts` 量測。

| 素材數 | 編輯                     | 前：50 層 undo 堆積 +MB | 後：+MB       | 前：每次編輯 p50 ms | 後：p50 ms | 前：probe patch（50 層）p50 ms | 後：ms |
| ------ | ------------------------ | ----------------------- | ------------- | ------------------- | ---------- | ------------------------------ | ------ |
| 1,000  | 頂層欄位（音量）         | 68.1                    | −1.2（約 0）  | 49.1                | 38.4       | 47.9                           | 41.1   |
| 1,000  | 單一素材屬性（音訊閘門） | 66.6                    | −0.9（約 0）  | 49.6                | 37.4       | 55.4                           | 57.8   |
| 10,000 | 頂層欄位（音量）         | 677.2                   | −14.8（約 0） | 605.8               | 482.6      | 595.4                          | 743.1  |
| 10,000 | 單一素材屬性（音訊閘門） | 664.7                   | −9.9（約 0）  | 592.9               | 480.7      | 597.6                          | 684.4  |

- 驗收「10,000 素材、50 層 < 20 MB」：達成（增加量低於 GC 量測誤差，負值是因為基準線含尚未回收的暫存物件）。
- 每次編輯 p50 只降約 20%：剩下的成本是整份 JSON 寫檔、`getProject()`／`emitChanged` 的 clone 與逐區段 `JSON.stringify` 比較，這些屬於階段 2 或另案。probe patch 在 10,000 素材略慢（約 +15–25%，單次量測，可能含雜訊），因為 `shareUnchanged` 要逐層比較。
- Windows 與真實 Electron main process：未量測。
