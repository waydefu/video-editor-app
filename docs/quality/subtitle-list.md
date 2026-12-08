# 大量字幕清單渲染量測（Issue #69，M3-02）

- 日期：2026-12-07
- 量測的 git SHA：`d1816a2`（元件程式碼未改動）
- 環境：Linux 容器（Linux 6.18）、Node v22.23.5、4 核心 CPU、jsdom + @testing-library/react、vitest 5.1.2。
- **重要限制**：jsdom 沒有版面（layout）與繪製（paint），也不是 Chromium 的 V8／React 開發建置設定；這裡只量測 React 協調（reconcile）與 DOM 建立的 JS 成本，絕對毫秒數只能當參考（真實 Electron 上的 JS 成本通常較低，但另加版面與繪製）。以相對成長（隨 cue 數的倍率）判讀比較可靠。

## 對象

字幕審核頁 `SubtitleStudio`（`src/renderer/components/SubtitleStudio.tsx`），其清單為 `src/renderer/components/subtitle-studio/CueListPanel.tsx`（每個 cue 一列、目前 cue 展開成 `CueInlineEditor`）。清單目前**沒有虛擬化**：所有 cue 都渲染成 DOM。

## 重現指令

```
npx vitest run --config vitest.bench.config.mts tests/bench/subtitle-list.harness.tsx --disableConsoleIntercept
# 只跑指定數量：BENCH_COUNTS=5000 npx vitest run --config ...（同上）
```

（全部約 3 分鐘；console 會印出大量 `[SUBTITLE] focus` 除錯記錄，表格是以 `|` 開頭的幾行。）

方法：每個數量先 mount 3 次取初始渲染中位數；接著在同一個已掛載的頁面上：在目前 cue 的 `textarea` 觸發 `change`（編輯單一 cue，10 次）、點選不同 cue 的列（切換目前 cue，10 次）、點選 `跳到` 按鈕（切換 active cue，10 次）。每個動作用 `fireEvent`（內含 `act`），計時為同步完成的牆鐘時間。cue 為約 2 秒長、每 3 秒一條的 AI 語音字幕，三分之一已確認，其餘待確認。

## 結果（jsdom，僅供參考）

| cue 數 | 渲染列數 | DOM 節點數 | 每列節點數 | 初始渲染 ms（3 次中位數） | 編輯單一 cue p50 / p95 ms | 切換目前 cue p50 / p95 ms | 跳到 cue p50 / p95 ms |
| ------ | -------- | ---------- | ---------- | ------------------------- | ------------------------- | ------------------------- | --------------------- |
| 100    | 100      | 2,249      | 22.5       | 192                       | 51.2 / 111.1              | 46.2 / 88.6               | 37.4 / 66.4           |
| 1,000  | 1,000    | 20,249     | 20.2       | 1,410                     | 327.4 / 495.9             | 292.9 / 407.3             | 340.6 / 488.6         |
| 5,000  | 5,000    | 100,247    | 20.0       | 8,716                     | 3,817.2 / 4,156.9         | 3,581.7 / 4,216.5         | 3,775.9 / 4,249.9     |

## 觀察

- DOM 節點數與 cue 數成正比（每列約 20 個節點），5k cue 約 10 萬個節點。
- 從 1k 到 5k（5 倍），初始渲染約 6 倍，但單次互動（編輯／切換）約 11–12 倍，呈現超線性（接近二次方）。
- 原因之一已在程式碼中確認：`CueListPanel.tsx` 的 `rows.map` 內每一列都執行 `visibleCues.filter(...)`＋`findIndex` 計算 `scoped`／`scopedIndex`，每次渲染為 O(n²)。為驗證，我曾暫時把它改成一次性預先計算（實驗後已還原，未提交）：5k cue 的單次互動由約 3.8 秒降到約 1.5 秒（初始渲染 8.7 秒降到 6.5 秒），即約 60% 的互動成本來自這個二次方迴圈；其餘約 1.5 秒是 5,000 列全部重新協調（列元件沒有 `memo`）。
- 每次互動（輸入一個字、切換選取）都會重新渲染整個清單，因為清單列沒有 memo、且列的 props 每次都是新的 closure。

## 結論：需要處理；虛擬化有必要（5k 等級），且應先修二次方迴圈

- 100 cue：每次互動約 40–50 ms（jsdom），可接受。
- 1,000 cue：每次互動約 300 ms（jsdom）；真實 Electron 可能低於此值，但邊界，輸入文字時可能有感覺卡頓：**需實機確認**。
- 5,000 cue：每次互動 3.6–3.8 秒、10 萬 DOM 節點，在任何實機上幾乎必然不可用。
- 建議順序：(1) 先把每列的 `scoped` 計算提到迴圈外（O(n²) → O(n)，低風險、約省 60%）；(2) 列元件 `memo` 化；(3) 若產品需要支援千條以上的字幕再做虛擬化（需處理 `cueRowRefs` 捲動到目前列、時間軸點擊定位、Shift 複選等依賴 DOM 列存在的行為）。其中 (1) 已於 Issue #69 的修正實作（見下方「修正後」）；(2)、(3) 尚未實作。
- 一般影片字幕數量（數十到數百條）不受影響；實際使用者字幕量上限：未確認。

## 修正後（Issue #69：提出二次方迴圈）

變更：`CueListPanel.tsx` 以 `useMemo`（依 `visibleCues`）一次算出每個 scope 的非排除字幕數與每筆字幕在其 scope 內的位置（`Map`），列內不再執行 `visibleCues.filter`＋`findIndex`；每列的上移／下移可用性判斷結果不變。未加入虛擬化。

**未做 `React.memo`**：列的 props（`selectCue`、`setStatus`、`moveCueAndSave` 等）來自 `useCueEditing`／`useCuePersistence` 等 hook，每次渲染都是新函式，沒有穩定的 props 可供 memo 比對。要讓 memo 生效得先把這些 handler 改成穩定參考（`useCallback` 或 latest-ref），牽涉閉包過期風險，不屬於「簡單且安全」的範圍，留待後續。

重新量測（同一台 Linux 容器、同一份 harness，指令：`BENCH_COUNTS=1000,5000 npx vitest run --config vitest.bench.config.mts tests/bench/subtitle-list.harness.tsx --disableConsoleIntercept`，單次執行；jsdom，僅供參考）：

| cue 數 | 初始渲染 ms | 編輯單一 cue p50 / p95 ms | 切換目前 cue p50 / p95 ms | 跳到 cue p50 / p95 ms |
| ------ | ----------- | ------------------------- | ------------------------- | --------------------- |
| 1,000  | 1,137       | 304.6 / 506.2             | 313.3 / 447.6             | 384.0 / 516.3         |
| 5,000  | 7,454       | 1,446.2 / 2,204.4         | 1,515.2 / 1,997.4         | 1,593.7 / 1,886.0     |

與修正前相比：5k 單次互動由約 3.6–3.8 秒降到約 1.4–1.6 秒（約 -60%），初始渲染 8,716 → 7,454 ms；1k 的差異（約 300 ms）在量測雜訊內，看不出改善（此規模的二次方成本本來就小）。剩下的成本是每次互動都重新協調全部列，需靠 (2) memo 化或 (3) 虛擬化處理；5k 仍然偏慢。

## 未量測

- 真實 Chromium 的版面／繪製成本、記憶體用量、捲動效能（jsdom 無法量測）。
- 同頁其他元件（`CueTimeline` 時間軸區塊、`VideoStage`）在大量 cue 時的成本，已含在整頁數字內但未分離。
- 影片播放中（active cue 隨播放時間自動變化）的連續更新成本；本次「跳到」是離散點擊。
- 獨立字幕審核頁（`StandaloneSubtitleReview.tsx`）；本次只量測專案內的 `SubtitleStudio`。
- 20k 以上的 cue。
