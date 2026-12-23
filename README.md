# SceneryWalker 素材整理

SceneryWalker 素材整理是 Windows 優先的桌面 App（Electron + React + TypeScript），用來整理、排序與剪輯大量影片／照片素材，加上片頭、配樂、字幕與浮水印後，以 FFmpeg 輸出成品並準備發布。適合需要處理長片、大量旅行或風景素材的創作者。

目前版本：**0.93.0**

## 主要功能

App 上方有五個分頁；打開就在「剪輯」。

- **剪輯**：把影片、照片或資料夾拖進視窗就會加入。左邊是素材，中間連續播放整部影片（含轉場、配樂和字幕），下面是時間軸。素材卡片和時間軸上的圖片都能直接拖曳換順序，拖卡片下方的把手就能剪頭尾；播放器下方可以分割（S）、再用一次、調音量、移除。進階設定都收在「更多」。
- **配樂**：加入背景音樂並設定混音，包含插入素材的音訊與快門音效。把 MP3 拖進視窗也會加到這裡。
- **字幕**：字幕審閱與編輯，可匯入／匯出 SRT，並可選擇用 AI 產生草稿與逐筆建議。
- **片頭**：建立片頭，可用文字描述想要的人物、故事與節奏，讓 AI 挑選片段；**浮水印**也在這個分頁。
- **成品**：管理輸出過的影片；**發布設定**和 **AI 發布素材**（標題、縮圖、說明與章節）也在這個分頁。

右上角的「輸出影片」隨時可用，輸出中會顯示進度。

其他特色：

- **輸出與續轉**：以 FFmpeg 輸出，長時間轉檔有 checkpoint，中斷後可續轉；輸出前會估算並檢查磁碟空間，空間不足時安全暫停；可使用硬體編碼器（如 QSV）加速。
- **手機遠端**：手機掃 QR Code 就能剪輯（剪頭尾、分割、換順序、音量、復原）、看預覽、開始輸出和控制進度，不需安裝 App。在家用同一個 Wi-Fi，外出用 Tailscale；可選擇記住手機並隨 App 自動啟動。
- **不改動來源**：預覽、字幕分析與輸出都不會修改或刪除原始來源檔。

## 隱私與 AI

- AI 分析只在使用者主動啟動時執行；此時才會送出取樣影格與背景文字，不會自動執行付費的長片分析。
- 字幕視覺分析使用另外設定的服務憑證。
- YouTube 等上傳功能一律需要使用者確認。
- 請勿把金鑰提交到版本庫。

## 系統需求

- Windows（主要支援平台）
- Node.js 22 以上
- FFmpeg 與 ffprobe：App 預設呼叫 PATH 中的 `ffmpeg`、`ffprobe`，也可用環境變數 `FFMPEG_PATH`、`FFPROBE_PATH` 指定完整路徑。CI 以 FFmpeg 8.1.2 與最新版測試。

## 快速開始（從原始碼）

```bash
git clone https://github.com/waydefu/video-editor-app.git
```

```bash
cd video-editor-app
```

```bash
npm ci
```

```bash
npm run dev
```

## 開發指令

| 指令                     | 用途                                       |
| ------------------------ | ------------------------------------------ |
| `npm run dev`            | 開發模式                                   |
| `npm run build`          | 清除輸出並建置主程序與介面                 |
| `npm run typecheck`      | 型別檢查                                   |
| `npm run format:check`   | Prettier 格式檢查（`npm run format` 修正） |
| `npm test`               | 執行 vitest 測試                           |
| `npm run smoke`          | Electron 冒煙測試                          |
| `npm run package:win`    | 建置並打包 Windows 可攜版                  |
| `npm run smoke:packaged` | 打包版冒煙測試                             |

CI（`.github/workflows/ci.yml`）依序執行 `npm ci`、`node scripts/audit.mjs`（高風險套件漏洞稽核）、格式檢查、型別檢查、`npx vitest run` 與建置。

## 打包 Windows 可攜版

`npm run build` 不需要額外檔案；但 `npm run package:win` 會把快門音效一起封裝，必須先提供已確認授權的原始 MP3：

1. 從 [Pixabay 原素材頁](https://pixabay.com/sound-effects/technology-camera-shutter-click-14671/) 確認授權並下載 `camera-shutter-click-14671.mp3`。
2. 放在 `assets/camera-shutter-click-14671.mp3`，或把環境變數 `SCENERYWALKER_SHUTTER_MP3` 設為該檔的完整路徑。
3. 封裝器會比對檔案的 SHA-256 是否為 `0AC71ECABF302784F5FFB9483C2939C46B1784AA0D016A322CB6D1A0ECA07B93`，不符就拒絕封裝。

此倉庫不含音效二進位檔。CI 只執行建置與功能測試，不驗證含外部素材的正式封裝。

## 專案結構

- `src/main/`：Electron 主程序（IPC、轉檔、字幕、AI、偏好設定、專案儲存等服務）
- `src/renderer/`：React 介面（分頁、各工作區、整部影片的播放器與元件）
- `src/shared/`：主程序與介面共用的型別與純函式規則
- `tests/`：vitest 測試
- `scripts/`：開發、冒煙測試、打包與驗證腳本
- `docs/`：文件與架構決策紀錄

## 文件

- [`CURRENT_PRODUCT_SPEC.md`](CURRENT_PRODUCT_SPEC.md)：產品規格
- [`docs/CHANGELOG.md`](docs/CHANGELOG.md)：變更紀錄（v0.78 起）
- [`docs/VERIFICATION.md`](docs/VERIFICATION.md)：驗證紀錄
- [`docs/UI_DESIGN_SYSTEM.md`](docs/UI_DESIGN_SYSTEM.md)：介面設計規範
- [`docs/adr/`](docs/adr/)：架構決策紀錄
- [`docs/README_HISTORY.md`](docs/README_HISTORY.md)：舊版 README／各版本發布紀錄（封存）
