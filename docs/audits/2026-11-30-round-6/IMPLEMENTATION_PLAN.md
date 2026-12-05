# M0–M6 實作交接與驗收計畫

本文件為第六輪技術債報告的實作指引。建議 Haiku 等代理按單一工作包執行；未執行部分不得標為完成。所有 PR 需以當時 main 重新核對，不從過期修復分支覆寫新提交。

## 共通流程

1. 讀取 CLAUDE.md、CURRENT_PRODUCT_SPEC.md、本報告與相關 ADR。
2. 確認基準 SHA、相關測試、明確不變量及依賴。建立分支。
3. 缺陷先新增可重現失敗測試；重構先 characterization test；最佳化先 benchmark。
4. 僅改指定模組與必要介面，不混入不相關功能。每次保留舊版格式與使用者行為。
5. 執行相關測試、npm run typecheck、npm run build、npm run format:check、git diff --check。
6. PR 附 before/after 證據、檔案範圍、相容性、失敗復原與尚未實測事項。兩個 Windows 矩陣需對同一 head 全綠。若任何真實功能回歸，停止合併。
7. 複審者針對新測試失效條件、取消、晚回應、磁碟錯誤、跨專案隔離與舊格式進行獨立覆核；不得宣稱虛構的代理討論。

## M0｜品質基準（可與 M1-01 平行）

### M0-01：可重跑靜態清冊

- 檔案：scripts/quality-baseline.mjs（新）、docs/quality/（新）、package.json（如需 script）。
- 先使用本機 Node 與 TypeScript AST 統計有效程式碼、函式複雜度、imports、巨型檔案、any/suppression、TODO、重複 channel。記錄工具版本與 SHA。
- 不要把行數硬上限當作唯一品質指標；未經審核不要刪碼。
- 驗收：輸出確定性、排除 generated/vendor、可重跑，報告區分候選與確認缺陷。

### M0-02：靜態分析、dead code、依賴

- 先離線或試驗分支評估 ESLint/Knip/dependency-cruiser/jscpd；不一次加入全部。
- 覆核 Electron IPC、動態載入、scripts、CSS selectors、打包入口的誤報。
- 驗收：依賴增加理由、鎖檔一致性、掃描報告與人工判定；新問題門檻逐步啟用，既有債務有 owner 和到期條件。

### M0-03：測試分類與覆蓋率基準

- 檔案：vitest.config.mts、tests、CI。
- 先列出所有 Linux 既有失敗的實際名稱與原因；不以 skip 掩蓋可跨平台的真缺陷。
- 建立 unit/integration/E2E/benchmark 分類。對 project/atomic output/IPC/checkpoint 等關鍵分支建立 coverage baseline。
- 驗收：Windows 原有完整 suite 不縮減；可跨平台子集可重跑。

## M1｜持久化（P0）

### M1-01：獨立字幕交易與復原（TD-01）

- 主檔：src/main/services/standalone-subtitle-store.ts；測試：tests/standalone-subtitle-store.test.ts 與新增 crash recovery suite。
- 設計有版本的 journal 或 immutable snapshot+pointer；明確定義 commit point。任一讀寫進入前完成復原，並避免讀取半套資料。不可把外部任意路徑放進可信交易。
- 舊草稿、workspace.json、每專案 latest pointer、legacy pointer 仍可讀取；preview capability 不得持久化。
- 驗收：模擬 create/save 的每一步中斷，重開後舊或新完整快照；ENOSPC/EACCES/rename/cleanup 失敗；外部改寫不被復原覆寫；malformed journal fail closed；原始影片、正式 SRT、其他專案不變。
- 使用實際檔案 fixture，另以隔離子程序終止測試檢查 restart；實體斷電留 M6。

### M1-02：共用檔案原語與交易 ADR（TD-08）

- 比較 atomic-output、ProjectStore、SettingsTransaction、checkpoint、output-history、standalone store。先寫 overwrite/no-clobber、rollback/roll-forward、visibility/durability 表。
- 每個 PR 只遷移一類儲存，不能用不相容的通用 helper 取代原本保障。
- 驗收：每個失敗點保留可復原資料，磁碟錯誤不假報成功；憑證保持加密、不進 log。

## M2｜應用層與工作生命週期

### M2-01：typed IPC 契約

- 文件：src/shared/domain.ts、src/main/preload.ts、src/main/ipc.ts、IPC contract tests。
- 建立 channel/arg/result/event 對應、runtime input validation、專案 scope 分類；先做無行為改變的契約層。
- 驗收：舊 renderer 介面及事件不變；非法輸入、取消、關閉與 stale generation 測試通過。

### M2-02：依領域拆 IPC

- 每次遷移一域：project/media → render/audio → subtitle/AI → publish/remote/update。
- 保留統一 activity gate、sender authorization、project context 與 admission；composition root 改具名依賴前先測試相容性。
- 驗收：所有 channel 唯一且對應，無新增循環依賴；跨域工作互斥矩陣及現有行為回歸通過。

### M2-03：工作 registry 與狀態機

- 設計 queued/preflight/running/cancelling/terminal 的 transitions，generation 與 abort 綁定。
- 驗收：取消重入、關窗、換專案、update seal、power countdown、遠端指令與晚完成事件全覆蓋。

## M3｜前端、字幕及 UI 效能

### M3-01：字幕重疊演算法（TD-06）

- 抽純函式並保留現有 scope/rejected/half-open interval 語意，先用原演算法作 oracle。
- 以隨機與極端密集區間 differential tests 確認等價；benchmark 1k/10k cues。
- 驗收：輸出集合完全一致、最壞複雜度下降、無選取與審核狀態回歸。

### M3-02：字幕工作台資料索引及列表

- 檢查 active cue 查找、dirty 比較、列表 render、快捷鍵和捲動。
- 虛擬化可先 PoC；保留鍵盤與輔助科技、焦點、多選、時間軸定位。
- 驗收：大型字幕操作延遲和 DOM 數量量測；既有 review 工作流程一致。

### M3-03：轉檔、字幕、主畫面狀態重構

- 分三個 PR，先定義狀態轉移、提取 hooks/selectors，再拆呈現元件。
- 測試 dirty guard、晚回應、取消、錯誤、工作台卸載後不得繼續寫入。
- 驗收：原 renderer tests 全綠，新增狀態轉移測試；不以單純行數降低代替功能驗收。

### M3-04：CSS 與 bundle

- 先建立 100/125/150% DPI、不同解析度、暗色主題的視覺基準；再依域抽 CSS、統一 token、評估 lazy import。
- 驗收：實際 build chunk/report、啟動與首次開啟工作台延遲、視覺回歸；無破版、無功能刪除。

## M4｜渲染效能研究

### M4-01：benchmark 與 telemetry

- 測量固定素材、轉場、字幕、音訊、解析度和 codec 的 per-stage latency、FPS、speed、peak RAM/TEMP、GPU、I/O、輸出時長與品質。
- 覆蓋 CPU/QSV/NVENC（只在可用實機）、短片與代表性長片、LOW_DISK/BALANCED/HIGH_SPEED。
- 驗收：記錄硬體、FFmpeg 版本、命令、參數、冷暖快取、重複次數、品質及基準變異；不虛構加速比例。

### M4-02：ETA 校準

- 在固定基準上引入硬體/codec/階段效能校準，區分目前階段與全工作 ETA。
- 驗收：對未參與校準的樣本比較誤差；硬體或參數變更時安全失效，無資料時保留保守預估。

### M4-03：中繼層、硬體濾鏡、stream copy PoC

- 各候選獨立 PoC；不得把 GPU 解碼等同整條 GPU pipeline。
- 驗收：畫面、字幕、時長、音訊同步、色彩、編碼品質、來源 SHA、checkpoint resume、RAM/TEMP 都通過；不符合即保留原路徑。
- 僅當 benchmark 證明有收益才 feature-flag 導入；不強制變更預設。

## M5｜大型專案資料

### M5-01：ProjectStore 量測

- 以 100/1k/10k sources/cues、50 undo snapshots 測 heap、I/O、編輯 p50/p95、重新開啟耗時。量測具名與未具名專案。
- 驗收：可重跑 fixture、保留來源檔及既有專案；得出瓶頸後才決定實作。

### M5-02：增量歷史與儲存 PoC

- 比較 structural sharing、command history、delta、分離 AI 大型欄位、SQLite 候選；先 ADR。
- 驗收：Undo/Redo、metadata rebase、字幕 revision、舊格式 round trip、故障回復與回退方案；不在此 PR 改產品格式。

### M5-03：來源 identity 驗證成本

- 評估 bounded concurrency 與索引失效；對權限不足、不存在、UNC、hard link、junction、同名、外部替換做測試。
- 驗收：相同或更嚴格的防覆寫，外部改寫偵測不退化；量測大量檔案與慢 I/O。

## M6｜治理及真實環境

### M6-01：CI 與文件

- 依 M0 證據建立品質門檻、動作 SHA 固定、AGENTS.md/CLAUDE.md 索引，規劃兩個 Windows 矩陣的必過政策。
- Ruleset 修改須明確授權；不得以降低保護、增 skip 或忽略不穩定測試換綠燈。
- 驗收：同一 head 兩矩陣全綠、文件與真實指令一致。

### M6-02：Windows GUI / packaged E2E

- 建立真實操作測試：新建/切換/儲存、匯入取消、字幕、BGM、Shorts、轉檔、續轉、更新、關閉。
- 驗收：打包版與開發版、不同 DPI、路徑、語系；實際發布涉及簽章與素材授權時保留既有前置條件。

### M6-03：長時間及實機驗收

- NTFS/exFAT/跨磁碟、磁碟滿、拔除、程序終止／實體斷電（僅隔離測試資料）、GPU、20 小時 soak、LAN、第三方 OAuth。
- 驗收：無原始素材覆寫、無意外關機或自動發布、無資料污染；失敗可理解且可復原。記錄硬體與實測數據，不以模擬測試冒充。

## 依賴順序

M0-01 與 M1-01 可先並行。M1-02 依賴 M1-01 與持久化調查。M2-01 → M2-02 → M2-03；M3-01 可獨立，M3-02/03 需契約穩定。M4-01 → M4-02/03；M5-01 → M5-02/03。M6-01 依 M0 基準，M6-02/03 持續驗證每批變更。

每一階段都可獨立收尾、保留回退路徑。不要求一口氣完成全部工作包，更不可用大規模重構 PR 同時改變既有產品行為。
