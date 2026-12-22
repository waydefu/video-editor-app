# 第六輪技術債、架構與效能稽核

日期：2026-11-30（台灣時間）

## 1. 裁決與證據

基準：main `fac9887c09bd19d415e22a80b0b22a510d19ae44`，tree `713b3081d0a47ef2da5840d5f9f9e30638750a70`，版本 0.88.0。合併後的 [CI run 46280141240](https://github.com/waydefu/video-editor-app/actions/runs/46280141240) 為 success。前一輪整合 PR #16 的兩套 Windows 測試各 1,009 pass、1 skip。

裁決：可以在現有架構上持續改善，不建議全面重寫。先暫緩新增功能，優先清償資料一致性、工作生命週期與結構性技術債。綠色 CI 不等於沒有缺陷。

本輪為唯讀原始碼重點審查、全倉庫清冊及既有紀錄核對；沒有重新執行整套測試、獨立六代理十輪討論、全量 AST 死碼掃描或實機效能量測。六個領域是審查分工，不是獨立代理回報。下列效能與重構提案不是已驗證的產品缺陷或加速成果。此 PR 只提交報告與計畫，不修改產品程式或 CI。

## 2. 結構基準

Git tree 未截斷：427 個 blob，src 下 152 個 blob，共 2,803,189 bytes。以下為固定 SHA 的文字行數（以換行切分，含最後空行時可能與 wc -l 差一行），不是圈複雜度。

- `src/renderer/styles.css`：10,084 行。
- `src/main/services/concat-render.ts`：4,269 行。
- `src/renderer/components/ConcatRenderModal.tsx`：4,239 行；62 個 useState、8 個 useEffect 呼叫。
- `src/main/ipc.ts`：3,388 行；122 個直接 ipcMain.handle 呼叫（另有其他註冊方式），registerIpc 有 27 個服務參數。
- `src/renderer/components/SubtitleStudio.tsx`：3,137 行；50 個 useState、16 個 useEffect。
- `src/shared/domain.ts`：2,616 行。
- `src/main/services/project-store.ts`：2,407 行。
- `src/renderer/App.tsx`：1,723 行；54 個 useState、10 個 useEffect。

檔案規模本身不是缺陷；重點是責任耦合、狀態不變量、依賴方向及變更成本。

## 3. 技術債清冊

優先度 P0 指下一階段優先處理，並非聲稱已重現致命 bug。每項均需建立可執行的基準與驗收證據。

### TD-01｜P0｜獨立字幕工作區跨檔案一致性

證據：`src/main/services/standalone-subtitle-store.ts:105-194`；[Issue #2](https://github.com/waydefu/video-editor-app/issues/2)。write 依序替換 draft SRT、workspace.json、latest pointer，catch 時回滾。程序被終止則 catch 不會執行，且無持久化 journal。這是已由程式結構確認的崩潰一致性缺口，未在本輪執行程序終止重現。

相對地 ProjectStore 已有 journal，SettingsTransaction 已有設定／加密憑證的 forward recovery，不能把 Issue #2 全部描述成未修。各實作的持久性語意仍需比較。

方案：先為獨立字幕建立明確 commit point、持久化 intent、啟動或首次讀寫前復原、讀寫序列化。journal 只能指向從合法 workspace ID 與 owner 推導的目標。保護原始媒體、正式 SRT、其他專案與外部改寫；保留無法復原的證據，不靜默跳過。沿用現有格式與路徑，先不引入 SQLite。

### TD-02｜P1｜專案快照成本與寫入放大

證據：`project-store.ts:638-667,2143-2190,2255-2390`。每次 mutate 複製完整前後狀態、JSON.stringify 比較，保留最多 50 個完整 undo 快照；具名專案對兩份完整資料及 journal 寫入。回復與來源變更規則不可移除。

方案：先量測 100/1,000/10,000 素材或字幕的 heap、序列化耗時、磁碟寫入量與 p95 編輯延遲；再評估 structural sharing、command/delta history、分離大型 AI 結果、增量持久化。SQLite 僅作 ADR/PoC 候選，保留 .swproj 匯入、匯出、遷移及回退。

### TD-03｜P1｜來源路徑查驗成本與防護語意

證據：`project-store.ts:2255-2264` 及 `protected-output-path.ts` 的 assertOutputPathNotProtected。每次具名保存依序 realpath/stat 所有來源及 BGM；慢磁碟、UNC 或大量來源可能放大耗時。identify 在非 ENOENT/ENOTDIR 錯誤退回絕對路徑，需針對無法確認 identity 的情境設計 fail-closed 策略及測試，不在本輪宣稱已重現覆寫。

方案：量測本機 NTFS、網路磁碟、遺失素材；研究 bounded concurrency 或有失效條件的索引。最後一次提交的別名、hard link、junction、大小寫保護不得弱化；遇不可判定情境拒絕或明確處理，不以永久快取取代驗證。

### TD-04｜P1｜IPC、工作生命週期、契約

證據：`ipc.ts:151-245`、preload.ts、domain.ts。registerIpc 注入 27 個服務，持有多個 AbortController 與 render admission；目前已有 activity gate、project context、handleProject 等保護，但跨領域集中造成維護成本。preload 有 188 個 invoke 呼叫（文字統計，非唯一 channel 數）。

方案：先建立 typed channel map 與 runtime 驗證邊界，按 project/media/render/subtitle/AI/publish/remote 分域拆 handlers；集中 job registry、取消與專案世代語意；採 dependency object / composition root，避免巨型 positional mocks。每次只遷移一個領域，保留 API、事件及錯誤訊息相容。

### TD-05｜P1｜React 狀態與 CSS 責任

證據：第二節；三個核心元件有 166 個 useState 呼叫合計。此前多輪修復涉及晚回應、取消、卸載後操作、未存資料與重入，說明需更明確狀態不變量。

方案：先為轉檔預檢、字幕審核與工作區離開定義狀態轉移圖；逐步採 useReducer、領域 hooks 與純 selectors；抽離呈現元件，維持現有 UX。CSS 依功能與 token 拆分，先建立視覺基準；不以檔案行數或 useState 數量下降作唯一成功標準。

### TD-06｜P1｜大型字幕的演算法與 UI

證據：`SubtitleStudio.tsx:146-171` overlappingCueIds 最壞 O(n²)，尤其大量互相重疊時；同檔約 2265 行與 StandaloneSubtitleReview.tsx 約 652 行使用全列表 map。後者亦用 JSON.stringify 比較 dirty、線性 find 查找 active cue。

方案：先用 differential/property test 比對重疊判斷（scope、rejected、相鄰、巢狀、零長度輸入）；研究 sweep-line O(n log n) 標記所有重疊 cue；建立區間查找及 ID map。虛擬化需保留 focus、鍵盤導航、多選、播放定位、可及性。以 1k/10k cue 的 render time、interaction p95 和 heap 為驗收。

### TD-07｜P1｜渲染管線與硬體資源

證據：`concat-render.ts:527-543,1078-1113,1988+`；`render-estimate.ts:36,341-361`；`docs/LONG_RENDER_PERFORMANCE_2026-11-23.md`。部分 GPU 解碼路徑 hwdownload 到 CPU，ETA 仍含固定 REALTIME_FACTOR；分段策略帶來多層中繼。皆為可研究的成本，不代表必然瓶頸。

方案：建立代表性素材 benchmark；記錄 per-stage FPS、speed、CPU/GPU、RAM、TEMP、disk I/O、重編碼次數及 ETA 誤差。比較 LOW_DISK/BALANCED/HIGH_SPEED、動態批次、硬體濾鏡、少層中繼及僅在等價條件下的 stream copy。任何新快路徑先 feature flag，不能取消 checkpoint 或資料保護；不承諾 20 小時縮短的比例。

### TD-08｜P1｜共用持久化與可觀測性

證據：project-store.ts、settings-transaction.ts、standalone-subtitle-store.ts、atomic-output.ts、render-checkpoint.ts、ai-settings.ts、youtube-upload.ts 分別維護寫入與清理策略。不同領域的 overwrite、rollback、forward commit、durability 要求不完全相同。

方案：列出各種 failure semantics 與現有測試，抽取共用低階原子檔案原語而非強迫所有資料使用同一交易政策；加上可關聯 job/project generation 的結構化 log、錯誤碼、時間與資源統計。憑證、媒體內容及私人路徑不得進入可外傳診斷資料。限制 log/快取成長並提供安全清理策略。

### TD-09｜P1｜測試與程式品質治理

證據：package.json 有 strict TypeScript、Prettier、Vitest、build；vitest.config.mts 有 coverage reporter，但 CI 沒有 coverage gate。未見 ESLint/Knip/依賴邊界或重複程式碼掃描的已配置門檻。第五輪報告記錄 Linux 51 個既有失敗，非本輪重新測得。

方案：先建立 baseline-only 掃描，人工查證 dead code、unused dependencies、cycles、duplication、unsafe types，禁止依工具報告直接大批刪碼。採 ESLint + TypeScript/React hooks rules、Knip、dependency-cruiser、jscpd 或功能等價的較輕方案，先證明收益再增加依賴；coverage/mutation 針對高風險模組逐步建立門檻。分離可跨平台 unit、Windows integration、實機 E2E、效能測試，不把 Linux 失敗一律隱藏。

### TD-10｜P1｜CI、發行與文件

證據：.github/workflows/ci.yml 使用 Windows FFmpeg 8.1.2/latest，read-only permissions、npm ci、audit、format、typecheck、build、Vitest。Ruleset 27797607 為 active，僅要求 verify (8.1.2)，非 strict up-to-date；latest 未強制。Actions 仍使用版本 tag。CLAUDE.md 的行數及檔案數量部分是 11/23 舊值。release.yml 已有 opt-in 打包冒煙及簽署路徑。

方案：新增可追蹤的 quality gate，固定 Actions SHA（先核對官方來源及相容性）；治理變更另開 PR/Issue，需 repo 管理授權，不能繞過現有 ruleset。考量 latest 上游波動，採明確失敗政策或聚合 gate，不讓外部下載偶發失敗被誤判為程式 regression。更新 AGENTS.md/CLAUDE.md 索引、文件優先順序、ADR 與實機發行矩陣。

## 4. 工作包與執行順序

每個工作包獨立 PR，小步提交，先證據、再修改、再回歸。詳細交接見同目錄 `IMPLEMENTATION_PLAN.md`。

- M0：建立客觀品質基準、技術債清冊與掃描。
- M1：字幕交易一致性、復原及共用持久化語意。
- M2：IPC 契約、工作生命週期、模組化拆分。
- M3：前端狀態、字幕演算法與 UI/CSS。
- M4：FFmpeg 效能 benchmark 與候選快路徑。
- M5：專案記憶體、歷史、I/O、來源索引。
- M6：測試矩陣、實機 E2E、治理與發行。

## 5. 不變量與限制

- 原始來源檔唯讀；正式輸出禁止未授權覆寫；取消後不得跨專案提交。
- 既有專案與字幕格式相容；不能用重構當作刪除功能或靜默遷移的理由。
- 同一 head 的兩套 Windows CI 都通過後才可考慮合併；保留原有 skip 理由，不得降低門檻掩蓋失敗。
- 實體 NTFS/exFAT、外接磁碟拔除、斷電、GPU、20 小時長片、真實 LAN/第三方帳號需另行驗收。沒有量測前不保證效能收益。
- 本輪未執行獨立子代理討論或重跑完整測試，不應在後續報告冒稱已完成。

## 6. 固定基準連結

- [基準 commit](https://github.com/waydefu/video-editor-app/commit/fac9887c09bd19d415e22a80b0b22a510d19ae44)
- [整合 PR #16](https://github.com/waydefu/video-editor-app/pull/16)
- [main CI](https://github.com/waydefu/video-editor-app/actions/runs/46280141240)
- [第五輪報告](https://github.com/waydefu/video-editor-app/blob/fac9887c09bd19d415e22a80b0b22a510d19ae44/docs/ROUND_5_WORKFLOW_AUDIT_2026-11-29.md)
- [持久化 Issue #2](https://github.com/waydefu/video-editor-app/issues/2)
- [Protect main ruleset](https://github.com/waydefu/video-editor-app/rules/27797607)
