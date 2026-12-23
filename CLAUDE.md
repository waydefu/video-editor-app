# CLAUDE.md

SceneryWalker 素材整理（`package.json` name：`scenerywalker-source-organizer`）：Windows 優先的 Electron + React + TypeScript 影片素材整理／剪輯 App。目前版本 **0.92.0**（Node >= 22）。

## 常用指令（取自 package.json scripts）

| 指令                                 | 用途                                                 |
| ------------------------------------ | ---------------------------------------------------- |
| `npm ci`                             | 安裝相依（CI 同樣用這個）                            |
| `npm run dev`                        | 開發模式；改主程序會自動重編並重開 App               |
| `npm run build`                      | clean + `tsc -p tsconfig.main.json` + vite build     |
| `npm run typecheck`                  | renderer、main、tests 三份 tsconfig 的型別檢查       |
| `npm run format:check`               | prettier 檢查（改完檔先 `npx prettier --write`）     |
| `npm test` / `npx vitest run <檔案>` | 測試；本機只跑相關的少數檔，完整測試交給 CI          |
| `npm run smoke`                      | Electron 冒煙測試                                    |
| `npm run package:win`                | build 後打包 Windows 版（`scripts/package-win.mjs`） |
| `npm run smoke:packaged`             | 打包版冒煙測試                                       |

CI：`.github/workflows/ci.yml`（job `verify`，矩陣 ffmpeg `8.1.2` 與 `latest`，所以檢查名稱為 `verify (8.1.2)`）。步驟：npm ci、`node scripts/audit.mjs`（等同 `npm audit --audit-level=high`，只排除檔內列出的單一公告例外）、format:check、typecheck、`npx vitest run`、build。另有 `release.yml`。

## 雲端（Linux）容器注意事項（省額度用）

- 雲端環境 `video-editor-app` 的設定腳本會先跑 `npm ci` 並安裝 `rtk`，開工時應已就緒，不必再裝；`npm ci` 本身只要約 4 秒。
- 省額度工具（設定在 `.claude/settings.json`、`.mcp.json`）：
  - **RTK**：PreToolUse hook 會把 Bash 指令改寫成 `rtk …` 來壓縮輸出；沒裝 `rtk` 時 hook 直接略過。要看原始輸出就用 `rtk bypass <指令>`，省了多少看 `rtk gain`。
  - **Serena**（MCP）：大檔案（如 `concat-render.ts`）優先用 Serena 依符號查找／讀取，不要整份讀。設定與快取在 `.serena/`（已被 gitignore）。
  - **Ponytail**（plugin）：要求最精簡的實作；`/ponytail` 可切換模式。
- 只跑跟改動有關的測試：`npx vitest run --changed origin/main`（或直接指定檔案）。完整測試約 47 秒，交給 CI。
- 容器的 ffmpeg 是 Ubuntu 的 6.1，CI 是 Windows + 8.1.2，Electron 執行檔也沒下載（需要時跑 `node node_modules/electron/install.js`，約 10 秒）。
- 需要 Windows 路徑、Windows 字型或 FFmpeg 7+ 的測試，在 Linux 會自動略過（`tests/helpers/platform.ts` 的 `requiresWindowsFonts`／`requiresFfmpeg7`；Windows CI 若缺 FFmpeg 7+ 會直接報錯，不會默默略過）。2026-11-30 實測 Linux 完整 `npx vitest run`：3 個測試檔失敗（3 個測試）、1245 個測試通過、58 個略過。
  剩下 3 個在 Linux（ffmpeg 6.1）失敗、原因未確認，CI 上是通過的，不必在容器內調查：`ffmpeg-safe-pause`（EMERGENCY 優雅停止後 partial 為 0 位元組）、`insertion-audio-render.integration`（source+BGM+SFX 混音偵測到靜音）、`preview-cache.integration`（黑場後第一個可見片頭影格）。

## 目錄地圖

- `src/main/`：Electron 主程序。`main.ts` 啟動、`preload.ts` 橋接 API、`ipc.ts` 只負責組裝（約 320 行），`commands/`＋`agent/` 是給 AI 代理與手機用的指令層（見 `docs/AGENT_CONTROL.md`），各領域 IPC handler 在 `ipc/`（通道型別契約在 `src/shared/ipc-contract.ts`）、手機遠端是 `services/remote-*.ts`（ADR 0074）、更新是 `services/portable-update*.ts`（ADR 0075；讀寫 `app.asar` 要用 `real-fs.ts`）、`services/` 約 100 個檔案（轉檔、字幕、AI、偏好設定、專案儲存等）。
- `src/renderer/`：React UI。`App.tsx`、`styles.css`（只是依序 `@import` `styles/` 下 22 個分區 CSS 的入口；改樣式請改對應分區檔，色彩變數在 `styles/tokens.css`）、`components/`（約 36 個元件）、`film/`（整部影片的播放器與播放位置 `FilmClock`）、`workspace/sources/`（剪輯畫面）。導覽與決策見 ADR 0073。
- `src/shared/`：main 與 renderer 共用的型別（`domain.ts`）與純函式規則（排序、時間軸、字幕文字、輸出畫布等）。
- `tests/`：vitest 測試（約 88 個項目）；`tests/renderer/` 是 React 元件測試、`tests/shared/` 是共用函式測試。
- `docs/`：文件（見下）。
- `scripts/`：開發、清理、冒煙、截圖、打包與各版本驗證用腳本（`.mjs`／`.cjs`／`.ps1`）。
- 根目錄：`README.md`（產品簡介）、`CURRENT_PRODUCT_SPEC.md`（產品規格入口）、`vite.config.mts`、`vitest.config.mts`、`tsconfig.main.json`、`tsconfig.renderer.json`、`tsconfig.tests.json`（只做型別檢查，涵蓋 `tests/`）。

## 不要整份讀（先 Grep 定位，再用 offset/limit 分段讀）

| 檔案                                      | 行數              |
| ----------------------------------------- | ----------------- |
| `src/renderer/styles/subtitle-studio.css` | 1725              |
| `src/renderer/styles/intro-studio.css`    | 1157              |
| `src/main/services/concat-render.ts`      | 5094              |
| `src/main/ipc/subtitle.ts`                | 1551              |
| `src/shared/domain.ts`                    | 2732              |
| `src/main/services/project-store.ts`      | 2836              |
| `CURRENT_PRODUCT_SPEC.md`                 | 363 行（約 58KB） |

（行數為 2026-12-22 以 `wc -l` 實測，之後會變動。）

## docs/ 簡述

- `README_HISTORY.md`：2026-11-30 以前的舊版 README（各版本發布紀錄，含 v0.78 之前的歷史）。
- `adr/`：架構決策紀錄（`0001-…` 起編號，另有一份 `ADR-011-…`）。
- `*_REPORT.md`（`V080_`～`V088_` 等）：各版本的復原／驗證報告。
- `*WORKING_NOTES*.md`（`PERF_`、`RESOURCE_…_V077`、`V088_SUBTITLE_REVIEW_`）：特定版本的工作筆記，內容多半綁定舊版本；是否完全過時：未確認。
- `quality/`：量測與品質基準（測試分類、靜態分析、ProjectStore、字幕清單／重疊、狀態轉移）。
- `VERIFICATION.md`、`CHANGELOG.md`、`PHASE_0_ARCHITECTURE.md`、`*_AUDIT_*.md`：驗證紀錄、變更紀錄、架構邊界、稽核；`*.json` 為基準測試或分析資料。

## 規則

- 合併到 `main` 需要 PR，且 `verify (8.1.2)` 通過（GitHub ruleset「Protect main」強制；Repository admin 可繞過，不要依賴繞過）。
- 不要提交金鑰；測試用假金鑰要明顯是假值（例如 `fake-key-for-test`）。
