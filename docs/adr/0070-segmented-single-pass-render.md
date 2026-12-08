# ADR-0070：分段單次渲染（M4-B，功能開關預設關）

日期：2026-12-07
狀態：Proposed（功能開關；Windows／FFmpeg 8.1.2 CI 驗證前不預設開啟）

## 背景

樹狀中繼層（reduction intermediates → BASE_MASTER）讓長時間軸的每一格被編碼多次（93 段約 4 次），最終母片又是單一程序，無法平行。

## 決策

`ConcatRenderRequest.segmentedSinglePass`（或環境變數 `SCENERYWALKER_SEGMENTED_RENDER=1`）開啟時，BASE_MASTER 改由 `renderSinglePassBaseMaster` 產生：

- **規劃**（`src/shared/segmented-render-plan.ts`）：輸出格長 T = 1001/30000 s。片段起點格 = `ceil(s/T)`，總格數 = `floor(D/T)`（與單一 graph 以 `-shortest` 對齊精確長度音訊時保留的格數相同）。切點只放在可切片段（無 zoom、非正片開始提示頁）本體中段，本體需 ≥ 30 格且避開轉場。每段約 1800 格或 `maxVisualInputsPerStage` 個片段。
- **畫面**：每段一個 FFmpeg 程序，第一個片段以 `-ss` 尋址並預捲 ≤ 30 格（解碼起點對齊 3 格倍數），`trim=start_frame:end_frame` 精確裁切；xfade offset 扣掉第一個片段的次格延遲（`firstClipLagSeconds`）。字幕與浮水印以 `setpts=(N+F0)*1001/30000/TB` 依全域時間套用。各段平行，直接輸出最終編碼。
- **音訊**：整條時間軸一次 audio-only pass（FLAC）。
- **串接**：concat demuxer 串流複製封裝成 MKV。不加 `-shortest`：它依 packet（解碼順序）切，遇 B-frame 會掉格。
- 含 HARD_CUT 提示頁轉場的時間軸退回樹狀流程。
- 取消時保留連續完成的前綴作為 partial。

## 已知差異（相對單一 graph）

- 每段第一個片段被 `-ss` 尋址，FFmpeg 把尋址量捨入到來源串流 timebase。輸出格若距兩個來源格的中點只有數十微秒，可能取到相鄰來源格。例如 25 → 29.97 fps 的重複格位置挪一格。測試中約每 1000 格出現 0–1 次，是孤立的單格，不會累積漂移，影音同步不受影響。
- 轉場混合比例可能差一個捨入階（xfade 進度以微秒時間戳計算）。
- 單次路徑的 fps 使用 `start_time=0`，預設路徑不變（功能關閉時 graph 字串與舊版相同）。

## 驗證狀態

- Linux（FFmpeg 6.1）：規劃單元測試、graph 等價測試（`segmented-render.integration`）；render 層測試以改寫 `-/filter_complex` 的本機 runner 連跑通過：格數相同、beep 誤差 ≤ 5 ms、低 PSNR 只限孤立 cadence flip 且對得上相鄰來源格。
- 真正的 `-/filter_complex` 路徑（FFmpeg 7+）只在 Windows CI 跑（`requiresFfmpeg7`），需開 PR 觸發。
