# 字幕重疊偵測演算法量測（Issue #68，M3-01）

- 日期：2026-12-07
- 量測的 git SHA：`f1bb713`（舊實作，改動前）；新實作為本次 commit（見 git log）
- 環境：Linux 容器（Linux 6.18）、Node v22.23.5、4 核心 CPU、vitest 5.1.2。數字只代表這台容器，不代表使用者的 Windows 機器。
- 對象：`src/renderer/components/subtitle-studio/helpers.ts` 的 `overlappingCueIds`（`useStudioState.ts` 在 `visibleCues` 變動時以 `useMemo` 呼叫）。

## 重現指令

```
npx vitest run --config vitest.bench.config.mts tests/bench/subtitle-overlap.harness.ts --disableConsoleIntercept
npx vitest run tests/renderer/subtitle-overlap-differential.test.ts
```

量測工具選擇：此專案的 vitest 5.1.2 下 `vitest bench`（`bench is not a function`）無法使用，改用自製計時 harness（`tests/bench/timing.ts`、`tests/bench/*.harness.ts`），以獨立設定檔 `vitest.bench.config.mts` 執行，不會被一般 `vitest run` 納入。固定種子 PRNG，先暖機 3 次再計時。

## 結果

資料集：realistic = 約 2.5 秒的字幕首尾相接、約 5% 帶 300 ms 重疊；worst = 所有 cue 兩兩重疊。

舊實作（SHA `f1bb713`，排序 + 內層提前結束）：

| cue 數 | 情境            | 標記為重疊的 id 數 | 次數 | p50 ms   | p95 ms   | max ms   |
| ------ | --------------- | ------------------ | ---- | -------- | -------- | -------- |
| 1,000  | realistic       | 103                | 200  | 0.039    | 0.150    | 1.556    |
| 1,000  | worst（全重疊） | 1,000              | 100  | 12.198   | 14.192   | 18.430   |
| 10,000 | realistic       | 989                | 200  | 0.282    | 0.494    | 2.131    |
| 10,000 | worst（全重疊） | 10,000             | 20   | 1358.182 | 1509.990 | 1776.850 |

新實作（sweep-line，排序後單次掃描）：

| cue 數 | 情境            | 標記為重疊的 id 數 | 次數 | p50 ms | p95 ms | max ms |
| ------ | --------------- | ------------------ | ---- | ------ | ------ | ------ |
| 1,000  | realistic       | 103                | 200  | 0.035  | 0.101  | 2.967  |
| 1,000  | worst（全重疊） | 1,000              | 100  | 0.045  | 0.068  | 0.235  |
| 10,000 | realistic       | 989                | 200  | 0.299  | 0.504  | 2.109  |
| 10,000 | worst（全重疊） | 10,000             | 20   | 0.993  | 1.981  | 2.090  |

## 實作與正確性

- 舊實作在 10k 全重疊時單次 1.36 秒，超過任務設定的 50 ms 門檻，因此依條件改為 O(n log n)：每個 scope 排序後掃描一次；cue 與「前面最大 end」比較（`maxEarlierEnd > start`），並與「排序後下一筆的 start」比較（`next.start < end`）即可決定是否重疊。長度為 0 或反向（end <= start）的 cue 永遠不重疊，掃描前先排除。
- 差異測試 `tests/renderer/subtitle-overlap-differential.test.ts`：把舊實作原樣凍結成 oracle，另加一份與排序無關的暴力 O(n²) 定義，三者結果必須完全相同。涵蓋：INTRO/MAIN 分 scope、REJECTED 排除（且不遮擋其他 cue）、end==start 相鄰不算重疊、巢狀、長度 0、反向區間、完全相同時間、未排序輸入，以及 400 組隨機（小時間格，刻意製造相等/相鄰）與 2,000 筆隨機大集合。全數通過。

## 結論：有瓶頸（僅限極端情境）

- 實際使用情境（稀疏重疊）舊實作 10k cue 只要約 0.3 ms，本來沒有問題。
- 只有「大量 cue 兩兩重疊」的病態資料，舊實作在 10k 時會到 1.4 秒；新實作約 1 ms，輸出與舊實作一致。
- 實務上字幕不太可能 10k 條全部互相重疊，因此這項改動主要是防禦性的，風險低（有差異測試保護）。

## 未量測

- 未量測真實 UI 中 `useMemo` 觸發頻率與整體重繪成本（見 `subtitle-list.md`）。
- 未在 Windows 或實際 Electron renderer（Chromium V8 版本不同）上量測。
- 未量測記憶體用量；未量測 cue 數大於 10k 的情況。
