# 狀態轉換圖：轉檔（Render）與字幕工作台（Subtitle workbench）

對應 issue #63（M3-03 剩餘項目）。結構拆分已在 PR #35–#37 完成；本文件補上明確的狀態轉換表，並對應到
`tests/renderer/state-transitions.test.tsx`。內容由程式碼推導；標示 **（推論）** 的是沒有單一狀態變數、由多個旗標組合而成的狀態，不是程式裡的具名 enum。

寫入規則（兩個領域共通）：

- 非同步回應只有在「發出請求時的世代仍是現在的世代」且「元件仍掛載」時才可寫入 state 或呼叫會寫入的 API。
- 世代的實作方式因檔案而異：`useMountedRef`（render 系列 hook）、effect 內的 `active`/`mounted` 區域旗標（字幕）、
  `latest*SignatureRef` 簽章比對（字幕專案儲存）、`startRenderInFlightRef`／`writeInProgress` 重入旗標。

## 1. 轉檔（`ConcatRenderModal` 與 `concat-render/*`）

來源：`use-render-start.ts`、`use-render-progress.ts`、`use-background-render-adoption.ts`、`use-render-estimate.ts`、
`use-mounted-ref.ts`；型別 `ConcatRenderProgress`／`ConcatRenderPhase`／`BackgroundJobSnapshot`（`src/shared/domain.ts`）。

### 1.1 狀態

沒有單一狀態機，狀態是 `ConcatRenderModal` 內數個旗標的組合 **（推論）**：

| 推論狀態                  | 旗標組合                                                          | 說明                                                      |
| ------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------- |
| IDLE                      | `rendering=false`，`result` 空                                    | 可編輯設定、可啟動                                        |
| STARTING                  | `startRenderInFlightRef=true`，`rendering=false`                  | `startRender` 正在等 pre-flight IPC（轉場秒數、預估）     |
| RENDERING                 | `rendering=true`，`cancelling=false`，`progress.phase` 為下列之一 | 主程序在跑；進度由 `concat:progress` 推送                 |
| CANCELLING                | `rendering=true`，`cancelling=true`                               | 已送出 `cancelConcatRender`，等 `startConcatRender` 收尾  |
| MONITORING                | `rendering=true`，`monitoring=true`                               | 本視窗沒有啟動轉檔，認領背景中既有的 `CONCAT_RENDER` 工作 |
| COMPLETED（終止）         | `rendering=false`，`result` 有值                                  | `progress` 被設成 `FINALIZING` 100%                       |
| FAILED／CANCELLED（終止） | `rendering=false`，`error` 有值，`result` 空                      | 取消與失敗用 `renderFailureMessage` 以訊息含「取消」區分  |

`ConcatRenderPhase`（`RENDERING` 內的子階段，由主程序決定）：`PREPARING`、`TRANSLATING_SUBTITLES`、`WAITING_FOR_MEMORY`、
`PAUSED_DISK_SPACE`、`RENDERING`、`FINALIZING`。`timingStatus`：`RUNNING`、`COMPLETED`、`FAILED`、`CANCELLED`、
`INTERRUPTED`、`PAUSED_DISK_SPACE`（只有 `RUNNING` 時 renderer 的秒數時鐘會前進）。

背景工作狀態（`BackgroundJobStatus`）：`RUNNING` → `COMPLETED`｜`FAILED`｜`CANCELLED`；後三者為終止狀態。

### 1.2 事件與允許的轉換

| 目前狀態              | 事件                                                                        | 下一個狀態      | 副作用                                                                                 |
| --------------------- | --------------------------------------------------------------------------- | --------------- | -------------------------------------------------------------------------------------- |
| IDLE                  | `startRender()`（無輸出目標）                                               | IDLE            | 忽略                                                                                   |
| IDLE                  | `startRender()`（主片、含片頭、開始提示頁未確認）                           | IDLE            | 設定錯誤並開啟提示頁，不呼叫 IPC                                                       |
| IDLE                  | `startRender()`                                                             | STARTING        | 設 `startRenderInFlightRef`                                                            |
| STARTING              | `startRender()` 再次觸發                                                    | STARTING        | **忽略**（同步重入防護）                                                               |
| STARTING              | 轉場秒數寫入失敗／預估失敗／`canRender=false`／使用者在資源提醒按「先返回」 | IDLE            | 設錯誤，不啟動                                                                         |
| STARTING              | pre-flight 回來時元件已卸載                                                 | （終止，無 UI） | **不啟動轉檔、不寫 state**（本次修正，見 §3）                                          |
| STARTING              | pre-flight 成功                                                             | RENDERING       | `setRendering(true)`、清除 result／error、進度設 `PREPARING`，呼叫 `startConcatRender` |
| RENDERING             | `concat:progress` 快照                                                      | RENDERING       | 覆蓋 `progress`，重設本機計時基準                                                      |
| RENDERING             | `cancelRender()`                                                            | CANCELLING      | `setCancelling(true)`，呼叫 `cancelConcatRender`                                       |
| CANCELLING            | `cancelConcatRender` 拒絕                                                   | RENDERING       | 設錯誤，`setCancelling(false)`                                                         |
| RENDERING／CANCELLING | `startConcatRender` 成功                                                    | COMPLETED       | 設 result、清 resume offer、history key +1、必要時開始 YouTube 自動上傳倒數            |
| RENDERING／CANCELLING | `startConcatRender` 拒絕且訊息含「取消」                                    | CANCELLED       | 設「已取消輸出」；**不**查詢 resume offer；重新準備自動輸出路徑                        |
| RENDERING             | `startConcatRender` 拒絕（其他錯誤）                                        | FAILED          | 設錯誤；查詢 resume offer（失敗不遮蔽原錯誤）；重新準備自動輸出路徑                    |
| 任一                  | `startConcatRender` 結束時元件已卸載                                        | （終止，無 UI） | **不寫任何 state，不查詢 resume offer，不重新準備輸出**                                |
| IDLE                  | 啟動時 `getBackgroundJobs` 回傳 RUNNING 的 `CONCAT_RENDER`                  | MONITORING      | 記下 job id；`adoptRunningJob` 以 `RENDERING` 進度播種                                 |
| IDLE                  | `getBackgroundJobs` 在卸載後才回來                                          | IDLE            | **忽略**                                                                               |
| MONITORING            | `onBackgroundJobs`：追蹤中的 job 仍 `RUNNING`                               | MONITORING      | 忽略                                                                                   |
| MONITORING            | `onBackgroundJobs`：其他 job id                                             | MONITORING      | 忽略                                                                                   |
| MONITORING            | 追蹤中的 job 變 `COMPLETED`／`FAILED`／`CANCELLED`                          | IDLE            | 清除追蹤 id、`rendering=false`、通知或錯誤、`COMPLETED` 時 history key +1              |
| IDLE（已結束追蹤）    | 之後又收到同一 job 的更新                                                   | IDLE            | **忽略**（追蹤 id 已清除，不會重複觸發）                                               |

預估（`use-render-estimate.ts`）：輸入改變時會作廢尚未回來的預估，只接受最新一次的回應（既有測試：
`concat-render-hooks.test.tsx`「drops a late response for superseded inputs」）；輸出目標同樣（`use-output-target.ts`，使用者手動選的路徑勝過較早發出的自動路徑回應）。

### 1.3 終止狀態與已知缺口

- 終止：COMPLETED、CANCELLED、FAILED、卸載。回到可再次啟動的 IDLE 時，`startRenderInFlightRef` 已在 `finally` 釋放。
- 缺口 1（推論，未改）：`receiveProgress` 沒有序號或時間戳比對。若 IPC 事件順序被打亂，較舊的 `RENDERING` 快照可能蓋掉
  `FINALIZING` 100%。Electron 同一 channel 的事件有序，且 `startConcatRender` 的回應走另一條 channel，實務上是否會發生：未確認。
- 缺口 2（推論，未改）：`cancelRender` 沒有檢查 `rendering`，在 IDLE 時也會送出取消並把 `cancelling` 設為 true。UI 只在轉檔中顯示取消按鈕，因此是否可達：未確認。
- 缺口 3（推論，未改）：`MONITORING` 時使用者仍可看到進度，但 `cancelRender` 呼叫的是 `cancelConcatRender`，是否會取消背景工作：未確認（屬主程序行為）。

## 2. 字幕工作台（`subtitle-studio/*`、`StandaloneSubtitleReview`）

來源：`useStudioState.ts`、`useCuePersistence.ts`、`useSubtitleDraftSync.ts`、`useAiGeneration.ts`、`useSubtitleFiles.ts`、`useStudioBootstrap.ts`、
`StandaloneSubtitleReview.tsx`；`SubtitleVisualJobStatus`（`src/shared/domain.ts`）。

### 2.1 狀態

專案字幕草稿（`useStudioState`）狀態是旗標組合 **（推論）**：

| 推論狀態         | 旗標                                                 | 說明                                                     |
| ---------------- | ---------------------------------------------------- | -------------------------------------------------------- |
| CLEAN            | `localDirty=false`，`busy=false`                     | 草稿等於專案字幕                                         |
| DIRTY            | `localDirty=true`                                    | 有未保存的修改（編輯、`setStatus` 在寫入前先設為 dirty） |
| SAVING           | `busy=true`                                          | `persistCueList` 內，等 `setSubtitleCues`                |
| STALE_DRAFT      | `latestSubtitleSignatureRef ≠ draftBaseSignatureRef` | 背景存檔或時間線改版，草稿的基底已過期；此時禁止寫入     |
| GENERATING       | `generating=true`                                    | `generateAiSubtitles` 進行中                             |
| BUILDING_PREVIEW | `buildingPreview=true`                               | 480P 片頭字幕代理建立中                                  |

視覺分析工作（`visualProgress.status`，`SubtitleVisualJobStatus`）：`IDLE`、`RUNNING`、`PAUSED`、`COMPLETED`、`CANCELLED`、`FAILED`。
終止：`COMPLETED`、`CANCELLED`、`FAILED`。

獨立字幕草稿（`StandaloneSubtitleReview`）：`dirty`（`cues` 與 `savedCues` 的 JSON 不同）與 `busy`（`withWrite` 進行中）；
`writeInProgress` ref 是同步重入防護。

### 2.2 事件與允許的轉換

| 目前狀態                  | 事件                                               | 下一個狀態                       | 副作用／備註                                                                                      |
| ------------------------- | -------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------- |
| CLEAN                     | 編輯文字／時間                                     | DIRTY                            | 與已存專案字幕逐筆比對，改回原值會回到 CLEAN                                                      |
| DIRTY／CLEAN              | `save()`／`setStatus()`，簽章三者一致              | SAVING                           | `setBusy(true)`，呼叫 `setSubtitleCues(cues, signature)`                                          |
| 任一                      | `save()`／`setStatus()`，簽章不一致（STALE_DRAFT） | 不變                             | **拒絕，不呼叫 `setSubtitleCues`**，顯示「已有新版」錯誤                                          |
| 任一                      | `setStatus(id, CONFIRMED)` 且該字幕時間重疊        | 不變                             | **拒絕**，不寫入、不設 dirty                                                                      |
| SAVING                    | 寫入成功                                           | CLEAN                            | 更新簽章 ref、`onProjectUpdated`、以回傳值重設草稿                                                |
| SAVING                    | 寫入失敗                                           | DIRTY                            | 設錯誤，`busy` 在 `finally` 釋放（除非 `keepBusy`）                                               |
| DIRTY                     | `generate()`／`startVisualAnalysis()`              | DIRTY                            | **拒絕**（避免覆蓋人工內容），顯示請先保存                                                        |
| CLEAN                     | `generate()`                                       | GENERATING                       | 結果回來後 `onProjectUpdated`、重設草稿；取消訊息顯示「AI 字幕分析已取消」                        |
| CLEAN                     | `startVisualAnalysis()`（獨立草稿 dirty 或 busy）  | CLEAN                            | **拒絕**                                                                                          |
| 任一                      | 背景專案存檔，簽章等於剛存的簽章                   | 不變                             | 視為自己的存檔，不當作外部修改                                                                    |
| CLEAN                     | 背景專案存檔（外部）                               | CLEAN                            | 以新專案重設草稿，保留仍存在的選取                                                                |
| DIRTY                     | 背景專案存檔（外部）                               | STALE_DRAFT                      | 保留草稿並顯示通知；之後所有寫入被拒絕，直到關閉重開                                              |
| Visual `RUNNING`          | `pause`／`resume`／`cancel`                        | `PAUSED`／`RUNNING`／`CANCELLED` | 操作被拒時只設錯誤，不改狀態（`resume` 例外：先樂觀設為 `RUNNING`，失敗後狀態沒有回復，見缺口 2） |
| Standalone 任一寫入進行中 | 再次 `save()`／匯出／套用                          | 不變                             | **忽略**（`writeInProgress`）；完成後 `busy` 釋放                                                 |
| Standalone                | 選取改變時，舊的證據畫面請求才回來                 | 不變                             | **忽略**（effect 的 `active` 旗標）；新請求結果才顯示                                             |
| Standalone                | 證據畫面或 AI 檢查回應在卸載後才回來               | 不變                             | **不呼叫 `onError`、不寫 state**（`mounted`/`active`）                                            |
| Standalone                | `workspace.id` 改變                                | 重設                             | cues、已存 cues、選取、播放位置全部重設                                                           |

### 2.3 已知缺口（推論，未改）

1. `useAiGeneration.generate` 沒有掛載檢查：卸載後 `generateAiSubtitles` 才回來時仍會呼叫 `onProjectUpdated` 並寫 state。
   結果已由主程序寫入專案，更新上層專案本身是正確的；寫入 state 在 React 18 為無害的空操作，因此未改，僅記錄。
2. `controlVisualAnalysis("resume")` 先樂觀設為 `RUNNING`，若操作拒絕只設錯誤、不回復為 `PAUSED`。是否會造成畫面顯示與實際不符：未確認（主程序進度推送可能很快覆蓋）。
3. `useStudioBootstrap` 的 `getUserPreferences`／`getSubtitleAnalysisVideo`／`getStandaloneSubtitleWorkspace` 沒有世代檢查：`project.id` 快速切換時，較早發出的回應可能蓋掉較新的。只讀取、不寫檔，影響限於畫面。是否可達：未確認。
4. `persistCueList` 在 `await` 期間若元件卸載，仍會呼叫 `onProjectUpdated` 與 setState；寫入本身已完成，保持上層一致是預期行為。

## 3. 測試對應與本次發現

`tests/renderer/state-transitions.test.tsx`：

| 要求                      | 測試                                                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 晚到／過期回應被忽略      | 證據畫面（選取改變）、背景工作清單卸載後才回來、背景工作終止後的重複更新（預估與輸出目標的既有測試在 `concat-render-hooks.test.tsx`） |
| 進行中取消                | 取消後以「取消」拒絕收尾（不查 resume offer、釋放旗標）；取消請求本身失敗時恢復                                                       |
| 卸載時 pending 的 promise | `startConcatRender` 成功／失敗、轉場秒數寫入、預估、背景工作清單、證據畫面；斷言寫入 API 沒被呼叫且沒有 act／unmounted 警告           |
| 非法轉換被忽略            | 重入 `startRender`、過期簽章存檔、重疊字幕確認、獨立草稿重入存檔、背景 job 終止後的更新                                               |

**發現並修正的錯誤**：`useRenderStart.startRenderUnguarded` 在 pre-flight 的 `await`（`setTimelineTransitionSeconds`、
`estimateConcatRender`、資源提醒確認）之後沒有檢查 `mountedRef`。使用者在 pre-flight 期間關閉轉檔視窗，仍會呼叫
`startConcatRender` 開始一個沒有 UI 的轉檔。修正：每個 `await` 之後若已卸載就直接返回（`src/renderer/components/concat-render/use-render-start.ts`）。

## 4. 主程序：轉檔工作生命週期（#57）

實作：`src/main/services/job-lifecycle.ts`（純函式，無 Electron）；使用處：`src/main/ipc/render.ts` 的 `concatJobs`（開始與續轉共用）。

```
QUEUED → PREFLIGHT → RUNNING → COMPLETED / FAILED / CANCELLED
   └────────┴──────────┴→ CANCELLING → CANCELLED（或轉檔已完成時 COMPLETED）
```

規則：

- 每個工作有遞增的 `generation`，並擁有自己的 `AbortController`。
- 非法轉換回傳 `false`，不丟例外、不改狀態。終止狀態不能再離開。
- `cancel()` 冪等：只有第一次會 abort；第二次、終止後、沒有工作時都是無動作。
- `finish()` 一定釋放工作槽；結果不合法時退回 `FAILED`。
- 進度事件只在 `job.isCurrent`（目前進行中的世代）時送出；舊世代或已結束的晚到事件被丟棄。
- 同一時間只有一個工作；忙碌檢查沿用 `concatJobs.busy || renderAdmission.busy`，錯誤訊息不變。

### 4.1 驗收項目與測試

| 項目               | 行為                                                                               | 測試                                                                      |
| ------------------ | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 取消重入           | 重複取消、遠端取消、終止後取消都無動作；下一個工作不受影響                         | `ipc-job-lifecycle`「cancel re-entry」、`job-lifecycle`                   |
| 準備階段取消       | 取消後不啟動轉檔並釋放 admission                                                   | `ipc-admission`（既有）                                                   |
| 關閉視窗／更新封存 | 準備中與轉檔中都回報忙碌；`sealForUpdate` 拒絕；封存期間不能開始新轉檔；結束後解除 | `ipc-job-lifecycle`「window close, update seal…」（沿用既有行為，只釘住） |
| 切換專案           | 轉檔中一律拒絕（「作業正在進行」），不會自動取消；沿用既有行為                     | 同上                                                                      |
| 電源倒數           | 新工作取消尚未執行的倒數；取消、失敗、`cancelled` 結果都不排程                     | `ipc-job-lifecycle`「power countdown」                                    |
| 遠端指令           | 遠端續轉與取消走同一條工作路徑；與 IPC 互相看得到對方的工作                        | `ipc-job-lifecycle`「remote commands」                                    |
| 晚到事件           | 舊世代或已結束工作的進度被丟棄；取消後才完成的 renderer 不會重複觸發終止通知       | `ipc-job-lifecycle`「late events」                                        |

### 4.2 未處理

- 音訊預覽（`audioPreviewController`）與其他背景工作尚未改用 `JobRegistry`；只有 concat 轉檔使用。
- Windows 實機的視窗關閉流程（`app:confirm-close`）未在此測；只測 `blockingWorkReason` 與 `sealForUpdate`。
