# 靜態分析基準線（report-only）

> **2026-12-22 現況**：未使用的檔案、套件、export 和型別 0；重複 export 0；邊界違規 0；循環依賴 0（379 個模組、1611 條依賴）；
> 重複區塊 0（`src`，344 個檔案）。沒有元素使用的樣式也已移除（198 個選擇器）。`tsconfig.main.json` 與 `tsconfig.renderer.json`
> 啟用 `noUnusedLocals`，未使用的變數會讓型別檢查失敗。以下是 2026-12-07 的原始紀錄，保留作為對照。

對應 issue #61（M0-01／M0-02）。目的：先把現況記錄下來，不讓 CI 失敗、不在這個 commit 修任何 finding。
擷取日期：2026-12-07，基準 commit `f1bb713`（`main`）之上，Linux 容器，Node >= 22。

## 如何執行

| 指令                     | 工具                      | 設定檔                    | 退出碼                           |
| ------------------------ | ------------------------- | ------------------------- | -------------------------------- |
| `npm run analyze:unused` | knip 6.53.0               | `knip.json`               | 0（`--no-exit-code`）            |
| `npm run analyze:deps`   | dependency-cruiser 18.9.0 | `.dependency-cruiser.cjs` | 0（所有規則 severity 為 `warn`） |
| `npm run analyze:dup`    | jscpd 5.4.3               | `.jscpd.json`             | 0（`exitCode: 0`）               |
| `npm run analyze`        | 以上三者依序              | -                         | 0                                |

三個指令都**沒有**接進 `.github/workflows/`。

新增 devDependencies（皆為精確版本）：`knip`、`dependency-cruiser`、`jscpd`、`@swc/core`。`@swc/core`
是 dependency-cruiser 的解析器：本專案用 TypeScript 7.0.2，dependency-cruiser 18.9.0 只支援 `>=2 <7` 與 `>=7.1 <8`，
直接用 tsc 解析會得到 0 個模組；設定 `parser: "swc"` 後可正確掃描 323 個模組、1341 條依賴。dependency-cruiser 仍會印出
`missing-tsc-transpiler` 提示，可忽略（swc 解析器不受影響）。`package-lock.json` 的套件條目由 239 增為 363（+124，含傳遞相依）。

**ESLint：未設定。** 本次沒有嘗試 typescript-eslint flat config（需新增多個套件與規則取捨，且與 TypeScript 7.0.2 的相容性未驗證）。
需要時另開 issue。

## `npm audit --audit-level=high`

新增套件**前後完全相同**，且**在新增前就已經失敗**（退出碼 1，與本次變更無關）：

- `cross-spawn` critical（GHSA-ghv9-86vm-4v8m、GHSA-m6qr-m48x-3xhh、GHSA-w3gc-668g-rf8f），經 `@electron/packager` → `@malept/cross-spawn-promise` → `cross-spawn@7.0.6`。
- `minimatch` low（GHSA-3924-r96c-gp9w），經 `@electron/packager` → `@electron/asar`。

兩者都是既有的 devDependency 鏈；本次新增的四個套件沒有引入任何新的 advisory（`npm audit` 輸出以 `diff` 比對一致）。
注意：安裝版本 `cross-spawn@7.0.6` 在 advisory 標示的範圍 `7.0.0 - 7.1.0` 內，npm 回報的 fix 是 `npm audit fix`；
是否為 advisory 資料的範圍錯誤，未確認。CI 的 `npm audit` 步驟因此在 `main` 上是否已經是紅的：未確認（CI 使用的 registry 資料時間可能不同）。

## 結果總覽

| 工具                         | 類別                    | 數量                                                                    |
| ---------------------------- | ----------------------- | ----------------------------------------------------------------------- |
| knip                         | 未使用的檔案            | 0                                                                       |
| knip                         | 未使用的 devDependency  | 1（`@testing-library/user-event`）                                      |
| knip                         | 未使用的 export         | 90                                                                      |
| knip                         | 未使用的 export 型別    | 62                                                                      |
| knip                         | 重複 export             | 2                                                                       |
| dependency-cruiser           | renderer → main         | 0                                                                       |
| dependency-cruiser           | main → renderer         | 0                                                                       |
| dependency-cruiser           | shared → main／renderer | 0                                                                       |
| dependency-cruiser           | src → tests             | 0                                                                       |
| dependency-cruiser           | 循環依賴                | 12（全部屬於 2 個群組，且每個環的最後一條邊都是 `import type`）         |
| jscpd（≥12 行、≥100 tokens） | 重複區塊                | 7 組；161 行（0.23%）／1071 tokens（0.23%）；掃描 296 個檔案、70,186 行 |

knip 的 entry 包含 `tests/**/*.test.{ts,tsx}`，所以「只被測試使用」的 export 不會被列出。

## 主要 findings 與分類

分類：**real issue**（確定是問題）、**false positive**（工具誤報或刻意設計）、**needs human review**（需要人決定）。

### knip

| Finding                                                                                                                                                                                                                                                                                                                                                                          | 分類               | 說明                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `@testing-library/user-event` 未使用                                                                                                                                                                                                                                                                                                                                             | real issue         | `grep -r user-event src tests scripts` 無結果。可移除。                                                                            |
| `estimateRenderOnDisk`（`src/main/services/render-estimate.ts:558`）、`cleanupOwnedDisposableTemp`（`src/main/services/render-disk-space.ts:605`）                                                                                                                                                                                                                               | real issue         | 全專案只剩定義那一處（`grep -rw` 計數為 1），是死碼。                                                                              |
| 其他 export 函式，例：`isPrivateLanAddress`、`extractSignedPortable`、`isAbortError`、`stripErrorPrefixes`、`srtTimestamp`、`isColorPresetId`、`startExternalExecutable`、`legacyLevelOneIdsForProject`、`buildIntermediateVideoCodecArgs`、`outputPurposeMatches`、`introClipToRenderItem`、`FileMenu`、`HistoryControls`、`SaveStateIndicator`、`sanitizeSubtitlePreviewStyle` | real issue（低）   | 檔案內仍有使用（出現 2–4 次），只是 `export` 沒有人用；可拿掉 `export`。是否為預留給測試或日後使用的公開面：需確認，故歸為低優先。 |
| 未使用的常數（`DEFAULT_VISION_MODEL`、`RENDER_TIMING_HEARTBEAT_MS`、`YOUTUBE_TITLE_LIMIT` 等 ~30 個，分布於 `src/main/services/*`、`src/shared/*`）                                                                                                                                                                                                                              | needs human review | 多為「具名常數」；有些是文件價值（規格上限），有些可能已被內聯。逐個決定。                                                         |
| `src/renderer/ui/icons.ts` 中 `IconArrowLeft` … `IconList` 等 ~25 個圖示                                                                                                                                                                                                                                                                                                         | false positive     | 圖示調色盤檔案刻意預先匯出整組圖示；未使用不影響 bundle（tree-shaking）。                                                          |
| `src/shared/domain.ts` 的 ~35 個未使用 export 型別（例：`ConcatRenderPhase`、`SubtitleVisualJobStatus`、`SourcePolicy`）                                                                                                                                                                                                                                                         | false positive     | 它是共用型別詞彙表；型別被同檔其他型別引用但沒有外部 import。移除 `export` 沒有收益。                                              |
| 重複 export：`render-disk-space.ts` 的 `DEFAULT_DATA_VOLUME_SOFT_RESERVE_BYTES｜ABSOLUTE_DISK_SAFETY_RESERVE_BYTES`、`MINIMUM_FILESYSTEM_HEADROOM_BYTES｜EMERGENCY_FREE_BYTES`                                                                                                                                                                                                   | needs human review | 同一個值以兩個名字匯出（別名）。是否為相容別名：未確認。                                                                           |
| `tests/renderer/shell-menus.ts` 的 `openFileMenu` 未使用                                                                                                                                                                                                                                                                                                                         | real issue（低）   | 測試輔助函式死碼。                                                                                                                 |
| `ffmpeg`（`tests/helpers/platform.ts`）、`@swc/core`                                                                                                                                                                                                                                                                                                                             | false positive     | 前者是被呼叫的外部程式，後者是 dependency-cruiser 的解析器；已在 `knip.json` 以 `ignoreBinaries`／`ignoreDependencies` 排除。      |

### dependency-cruiser

邊界規則（`renderer-not-import-main`、`main-not-import-renderer`、`shared-not-import-main-or-renderer`、`not-to-test`）目前全部為 **0 違規**
（另以 `grep` 確認 `src/renderer`、`src/shared` 沒有 import `main/`，`src/main`、`src/shared` 沒有 import `renderer/`）。

12 個 `no-circular` 分成兩個群組：

| 群組                                                                                                                                                                                                                                     | 數量 | 分類                                                 | 說明                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `renderer/app/useProjectViews.ts` ↔ `renderer/workspace/{registry.tsx,types.ts,useWorkspaceRouter.ts,leave-guard.tsx}`，再經 `registry.tsx` 連到 `IntroStudio`、`ConcatRenderModal`、`YoutubeSettingsModal`、`SubtitleStudio` 等頁面元件 | 11   | false positive（執行期）／needs human review（結構） | 回邊皆為 `import type`（`workspace/types.ts:15` `import type { ProjectViews }`、`workspace/registry.tsx:8` 同），編譯後會被抹除，執行期沒有循環。但型別層級的雙向依賴代表 `ProjectViews` 放錯位置；可把它移到 `workspace/types.ts` 或共用型別檔。 |
| `main/services/portable-update.ts` ↔ `main/services/portable-update-install.ts`                                                                                                                                                          | 1    | false positive（執行期）／needs human review（結構） | `portable-update-install.ts:7` 為 `import type { PortableManifest }`，同樣是型別回邊。                                                                                                                                                            |

規則 `no-circular` 目前使用 `tsPreCompilationDeps: true`，所以型別回邊也算。若想只追蹤執行期循環，可改為 `"specify"` 或 `false`（未試）。

### jscpd（7 組，已掃描 `src`，不含 tests）

| 位置                                                                                                                                        | 規模              | 分類               | 說明                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `main/services/ai-settings.ts:354-379` ↔ `main/services/youtube-upload.ts:376-401`                                                          | 26 行／166 tokens | real issue         | 兩個 `mutate`（寫入鏈＋`SettingsTransaction` commit＋回滾 snapshot）逐行相同，正是 ADR-0069 提到的可共用 store 樣板。 |
| `main/services/codex-cli-provider.ts` ↔ `main/services/openai-provider.ts`（3 組：118-130 ↔ 568-580、180-218 ↔ 670-708、230-246 ↔ 728-742） | 13／39／17 行     | needs human review | 兩個 provider 的 prompt／schema 組裝重複；是否刻意各自演進（不同 provider 行為）：未確認。                            |
| `main/services/gemini-material-analysis.ts:22-44` ↔ `main/services/gemini-publish-review.ts:17-39`                                          | 23 行／141 tokens | needs human review | 兩個 Gemini 客戶端的請求樣板。                                                                                        |
| `main/ipc.ts:1247-1274` ↔ `main/ipc.ts:1435-1462`                                                                                           | 28 行／143 tokens | needs human review | 同檔內兩個相似的 handler。`ipc.ts` 正由另一個工作拆分，等拆分完成後再評估（本次不動）。                               |
| `renderer/components/MediaInsertionModal.tsx:128-142` ↔ `:149-163`                                                                          | 15 行／103 tokens | real issue（低）   | 同檔兩段相同 JSX。                                                                                                    |

## 限制與未驗證

- 只在 Linux 容器跑過；Windows 專用路徑的程式碼同樣會被掃描，但條件式 import 或平台分支的未使用判斷未驗證。
- knip 的 entry 為手動列舉（`knip.json`）；經由字串動態載入的檔案（例如 Electron 的 preload 路徑、`scripts/` 以外的腳本）可能被誤判，目前結果「未使用的檔案 = 0」。
- 分類為人工判讀，未逐項執行刪除後的 build／test 驗證；本 commit 不修任何 finding。
- 閾值（`minLines 12`、`minTokens 100`）是任意選擇；調低會增加雜訊，未做敏感度分析。
- CI 沒有接這些指令；要不要設成 PR 上的 required check、或改成「不得新增違規」的 ratchet，需要另外決定。
