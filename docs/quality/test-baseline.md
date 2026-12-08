# 測試分類與覆蓋率基準（Issue #62，M0-03）

- 日期：2026-12-07
- 量測的 git SHA：`c076e4a`（加上本次 commit 的分類設定與守門測試）
- 環境：Linux 容器（Linux 6.18）、Node v22.23.5、4 核心 CPU、vitest 5.1.2、`@vitest/coverage-v8` 5.1.2、容器內 ffmpeg 6.1.1（Ubuntu）。CI 為 Windows + ffmpeg 8.1.2／latest，因此下方的略過與失敗只代表 Linux。

## 重現指令

```
npm test                       # 與以前相同：全部 174 個檔案、1,310 個測試
npm run test:unit              # 只跑 unit project
npm run test:integration       # 只跑 integration project
npm run test:renderer          # 只跑 renderer project
npx vitest run --coverage --coverage.reportOnFailure=true --coverage.reporter=json-summary --coverage.reportsDirectory=<任意目錄>
```

（有任一測試失敗時，vitest 預設不輸出覆蓋率報告，所以在 Linux 上需要加 `--coverage.reportOnFailure=true`。）

## 1. 分類方式

零新依賴，使用 vitest 內建的 `projects`（`vitest.config.mts`）把 `tests/` 切成三個互斥的 project：

| project     | 規則                                                                                                                                                                                      | 檔案數 | 測試數 | 本機耗時 |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------ | -------- |
| unit        | `tests/**` 中，不屬於下面兩類者（純函式、全 mock 的服務）                                                                                                                                 | 59     | 333    | 約 5 秒  |
| integration | 清單 `tests/helpers/integration-files.mts`（真實暫存目錄／檔案系統、真的 spawn 子行程）＋所有 `*.integration.test.ts`（真實 ffmpeg）                                                      | 77     | 571    | 約 15 秒 |
| renderer    | `tests/renderer/**`（React／jsdom 元件測試，含少量純 `.ts` helper 測試）                                                                                                                  | 38     | 406    | 約 25 秒 |
| benchmark   | `tests/bench/*.harness.ts(x)`，不在上述 project 內，也不在預設 `vitest run` 內；以 `vitest.bench.config.mts` 另外執行（見 `subtitle-overlap.md`、`project-store.md`、`subtitle-list.md`） | 3      | —      | —        |

合計 59 + 77 + 38 = 174 個檔案、333 + 571 + 406 = 1,310 個測試，與全量 `npx vitest run` 完全一致。改分類之前（SHA `c076e4a`）全量為 173 個檔案、1,309 個測試；多出的 1 個檔案／1 個測試是本次新增的守門測試 `tests/test-classification.test.ts`，除此之外沒有任何測試被新增、移除或略過。

重要的安全設計：

- 預設 `npm test`／`npx vitest run`（CI 使用的指令）仍執行全部三個 project，沒有縮減、沒有新增 skip。
- integration 設為 `sequence.groupOrder: 1`：unit 與 renderer 先一起跑完，再單獨跑 integration。用意是減少真實 FFmpeg 吃滿 CPU 時對 jsdom 測試的干擾。CI 上 `App.test.tsx` 個別測試 5 秒逾時（main 的 `f1bb713` 與 PR #77 都出現過）的根因**不是**這個，而是點擊競態：輸出對話框的預估會隨非同步輸入陸續到齊而重跑，重跑期間「OK，開始輸出」按鈕暫時停用，測試若剛好在停用時點擊，點擊被忽略，`startConcatRender` 永遠不會被呼叫。CPU 越忙越容易撞上。已改用 `clickStartRender` 輔助函式：在 `waitFor` 內重試點擊，直到真的呼叫了 `startConcatRender` 為止（本機 4 核全滿負載下，原本 8 次失敗 3 次的 3 個測試連跑 6 次 0 失敗，整份檔案 2 次 102/102）。
- integration 以「明列清單」界定，而 unit 是「其餘全部」：新增的測試檔若忘了加入清單，會落入 unit 而照樣執行，不會被默默漏掉。`tests/test-classification.test.ts` 檢查清單中的檔案存在、無重複、已排序，避免清單過時。
- 判定準則是啟發式的（機械地依檔案內是否出現 `mkdtemp`／`tmpdir(`、是否 spawn 真實子行程、檔名是否 `.integration.`）；有些被歸入 integration 的檔案只是用暫存目錄寫幾個小檔（例如 `ai-model-catalog.test.ts`），並非真的很重。若要更細，可再從清單中調整，不影響全量執行。
- 沒有任何測試真正啟動 Electron 本體（`electron` 只被 mock）；此處的 integration 等於「真實檔案系統／真實 ffmpeg／真實子行程」。

## 2. Linux 上失敗與略過的測試

全量（`npx vitest run`，不含覆蓋率）：3 個失敗、1,249 個通過、58 個略過（共 1,310），與 CLAUDE.md 記載一致（連續兩次執行結果相同）。

### 失敗（3 個，已確認與 CLAUDE.md 所列相同；原因未確認，CI 上通過）

| 測試檔                                             | 測試                               | 現象                                                        |
| -------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------- |
| `tests/ffmpeg-safe-pause.test.ts`                  | EMERGENCY 時優雅停止並保留 partial | 停止後 partial 為 0 位元組（CLAUDE.md 描述）                |
| `tests/insertion-audio-render.integration.test.ts` | source+BGM+SFX 混音                | 斷言 `silence_duration` 不應出現，但偵測到靜音              |
| `tests/preview-cache.integration.test.ts`          | 黑場後第一個可見片頭影格           | 錯誤「FFmpeg 未產生有效片頭縮圖」（`preview-cache.ts:592`） |

三者都與容器的 ffmpeg 6.1 行為有關，本次未調查根因（依 CLAUDE.md 不必在容器內調查）。

另外：在**開啟覆蓋率**的全量執行中，3 次裡有 2 次多出第 4 個失敗 `tests/renderer/App.test.tsx > can cancel the default 60-second YouTube preparation without removing the completed MP4`；單獨執行（有／無覆蓋率）皆通過，一般全量執行也通過，該測試同樣經過「OK，開始輸出」的點擊路徑，推測是上述點擊競態在插樁變慢時顯現；改用 `clickStartRender` 後未在覆蓋率模式下重測，未確認。

### 略過（58 個）

| 原因                                                        | 數量 | 檔案（略過數）                                                                                                                                                                                                                                             |
| ----------------------------------------------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 需要 Windows 字型（`requiresWindowsFonts`，`win32` 才執行） | 22   | `concat-render.integration.test.ts`（22）                                                                                                                                                                                                                  |
| 需要 FFmpeg 7+（`requiresFfmpeg7`，容器為 6.1）             | 18   | `concat-render.integration`（5）、`concat-no-clobber`（6）、`audio-track-gates-v075`（3，整檔略過）、`audio-processing.integration`（3）、`insertion-audio-render.integration`（1）                                                                        |
| 只在 Windows 執行（`process.platform === "win32"`）         | 18   | `render-temp-scheduler`（9，整檔略過）、`render-disk-space`（3）、`user-preferences`（2）、`output-path`（1）、`protected-output-path`（1，Windows 大小寫差異）、`render-estimate`（1）、`render-temp-cross-volume.integration`（1，整檔略過，另需 E: 槽） |

加總 22 + 18 + 18 = 58。Windows CI 若缺 FFmpeg 7+，`tests/helpers/platform.ts` 會直接報錯而非略過。`protected-output-path.test.ts` 另有一個 symlink 測試在建立 symlink 遇 `EPERM` 時 `ctx.skip()`（Linux 上不會發生）。

## 3. 覆蓋率基準（v8，Linux，全量執行）

整體（303 個被載入的檔案）：Statements 69.14%、Branches 63.53%、Functions 65.63%、Lines 72.61%。注意：Linux 上略過了 58 個測試，且 3 個失敗，所以與 Windows CI 的覆蓋率會不同（尤其是 `concat-render.ts`，它的大部分整合測試是 Windows／FFmpeg 7 限定）。覆蓋率只統計測試過程中被載入的檔案。

高風險模組：

| 模組                                             | 行覆蓋率            | 分支覆蓋率          | 函式覆蓋率 |
| ------------------------------------------------ | ------------------- | ------------------- | ---------- |
| `src/main/services/project-store.ts`             | 90.63%（890/982）   | 78.56%（821/1,045） | 92.00%     |
| `src/main/services/atomic-output.ts`             | 96.03%（97/101）    | 91.42%（64/70）     | 85.71%     |
| `src/main/services/standalone-subtitle-store.ts` | 81.81%（63/77）     | 71.87%（46/64）     | 73.91%     |
| `src/main/services/settings-transaction.ts`      | 93.33%（28/30）     | 62.50%（5/8）       | 80.00%     |
| `src/main/services/render-checkpoint.ts`         | 89.79%（519/578）   | 69.33%（373/538）   | 85.82%     |
| `src/main/ipc.ts`                                | 41.60%（691/1,661） | 24.28%（335/1,384） | 25.86%     |
| `src/main/services/concat-render.ts`             | 38.69%（573/1,481） | 27.74%（445/1,604） | 33.21%     |

觀察：狀態與檔案寫入類模組（project-store、atomic-output、settings-transaction、render-checkpoint）覆蓋良好；`ipc.ts` 與 `concat-render.ts` 偏低，其中 `concat-render.ts` 在 Linux 上因略過 Windows／FFmpeg 7 限定的整合測試而被低估，實際 Windows CI 數字：未量測。`ipc.ts`（IPC handler 的註冊與委派）多由合約／安全類測試以字串或 mock 驗證，真正的 handler 邏輯覆蓋低。

未新增任何 CI 覆蓋率門檻，也未更動 CI 設定。

## 未量測／未做

- Windows CI 上的覆蓋率與略過數（此處只在 Linux 容器）。
- 失敗 3 個 ffmpeg 測試的根因；覆蓋率下 `App.test.tsx` 偶發失敗是否已由 `clickStartRender` 解決（推測是，未在覆蓋率模式重測）。
- 分類是依檔案層級；同一檔案內混合單元與整合的測試未再拆分。
- 覆蓋率只量到「被測試載入的檔案」；從未被任何測試匯入的原始檔不在 303 個檔案內，未統計。
- `scripts/` 內的驗證腳本、`npm run smoke` 冒煙測試不在此分類內。
