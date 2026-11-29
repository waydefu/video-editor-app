# 第四輪全專案交叉審查與修復（2026-11-29）

## 基準與策略

- SceneryWalker 素材整理 `0.88.0`，基準為第三輪 PR #14 最終 commit `9fe9d1c5766a5227a0c62905e61bec5b77c895ab`，其 Windows FFmpeg 8.1.2/latest CI run `46273330800` 各 889 通過、0 失敗、1 跳過（890）。
- 主分支仍為 PR #12 合併後 `36f1969`；第四輪基於 PR #14，避免重新引入上輪缺陷。若 PR #14 尚未合併，第四輪 PR 以 PR #14 的分支作為 base，避免顯示重複差異。
- 第一階段六位代理分別審查不同邊界；第二階段交換為 A↔C、B↔E、D↔F。每組先停手、另一組才修改其文件；不只重述首輪結果，優先獨立重現與新回歸。主審查負責跨層收斂、共用文字處理及佈局、驗證與交付。

## 第一階段：獨立審查

| 組別         | 新的審查面                                         | 直接修復                                                                                                                                                                                                | 回歸證據                                                                       |
| ------------ | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| A 媒體 I/O   | 並發 preview、版本化 URL、匯入容錯、音訊試聽與清理 | UUID 暫存與原子 marker，immutable URL 必須匹配資產版本，單檔/資料夾錯誤不破壞整批匯入，拒絕非有限截取時間、確認來源版本、只清除本 app 可辨識的暫存文件，正確選用其他 TEMP root 的有效快取。             | 6 個 red→green；6 suites 31/31                                                 |
| B 時間軸資料 | undo/redo、插入與順序、遷移、時間與版本邊界        | 多次安插同一素材恢復順序、照片時長同步既有安插、保留背景技術 metadata、不漏掉調色關閉的 revision、subtitle token 包含實際時間軸輸入防 undo ABA、拒絕不合法 BGM 時間。                                   | 9 個 red→green；6 suites 108/108，相關 14/14                                   |
| C 長片渲染   | child lifecycle、資源及磁碟、checkpoint 搬移       | 使用 close 等待 stderr/progress drain，stop timer 單次提交、取消監聽器清理，搬移後版本確認避免刪錯檔案，磁碟 planner 不跨卷計入清除或將同卷當 fallback；FFmpeg 文字 literal。                           | 4 個 red→green；4 suites 39/39                                                 |
| D 操作 UI    | BGM、Shorts、AI 發布工作台                         | 逐曲目 patch 不丟其他未儲存編輯、保存原音與離開 guard、舊 Shorts token 不覆蓋新選擇且成功後更新一次性 token、AI 未存不能生成、晚回應與儲存失敗不覆蓋或關閉。                                            | 4 個 red→green；原 App 101/101，全 renderer 初驗 173/173                       |
| E AI 網路    | 批次、取消、cache、生成／發布                      | 長片翻譯分批且保留順序、取消不落 cache、視覺 cache 內容與 frame 驗證、模型多帳號 refresh 交易、AI 發布模式保護人工編輯與選擇、local fallback 一致、僅 provider 錯誤觸發 fallback、佇列內 commit guard。 | 12 項新增 regression（9 明確 red→green、3 service guard）；定向及 main tsc通過 |
| F 安全與 IPC | SSE 資源、JSON 錯誤、電源                          | 慢讀者 backpressure 斷線、每 session SSE 上限，JSON 與錯誤路徑遮蔽，非法的電源 trigger/action 不啟用，修改停用電源時取消目前倒數。                                                                      | 5 個 red→green；11 suites 76 pass / 2 原有 Linux failures                      |

## 第二階段：交換審查

| 交換方向 | 獨立檢查與新修復                                                                                                                                      | 證據                                          |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| A → C    | 磁碟搬移 planId 綁定 TEMP 位置與依賴；多個 artifact 搬移時目的檔在 commit 前被替換須拒絕、保留來源及外部檔案。                                        | 2 red→green；2 suites 38/38                   |
| C → A    | 預覽生成期間外部改寫來源、最後一刻取消、舊 URL 配新快取路徑；pin stat identity 與 manifest key，出版前後校對來源。                                    | 3 red→green；5 suites 24/24（含 FFmpeg 整合） |
| B → E    | 部分快取命中時與新結果依 frame 順序合併；Resume 的 cursor、prefix、frame ID 與時間嚴格驗證，不准損毀狀態跳過影格／加入無效 cue。                      | 6 red→green；6 suites 27/27                   |
| D → F    | 電源停用/變更保存可能等待慢磁碟或失敗，已排定的安全敏感動作仍可能倒數。對合法新設定先立即取消，依舊向使用者報告保存失敗。                             | 1 red→green；3 suites 31/31                   |
| F → D    | BGM 保存多筆、AI context→assets、Shorts render→prepareOutput，若 workspace 卸載／換專案不能繼續送過期 IPC；以 project operation lifetime token 保護。 | 3 red→green；D suite 7/7，renderer tsc        |
| E → B    | 待決定（PENDING）清單重複安插再撤回的原始順序；virtual pending index 以唯一隱藏來源計算，修正不同復原順序。                                           | 1 red→green；ProjectStore 3 suites 83/83      |

## 主審查的補強

- 浮水印堆疊及縮圖 80 UTF-16 單位限制以 Unicode grapheme 為邊界；縮圖非法數值/時間/格式/位置 fail closed，保留有限 stderr。浮水印、主片頭提示、縮圖 drawtext 使用 `expansion=none`，不解讀使用者的 `%{...}`。Linux FFmpeg 實驗，`100% %{pts}` 舊指令產生 `Stray %`，新版無該錯誤。
- AI Auto 模型當後續檢測 400/404/422，確實降級該模型而非字串 `auto`；落盤失敗不回傳矛盾的成功結果。測試以模擬持久化錯誤及實際舊 API 回應確認 red→green。
- ProjectStore 的 publish commit validator 在同一序列化寫入佇列驗證，避免已排隊的修訂使原本同步檢查失效；獨立 queue regression 在基準失敗、修復後通過。

## 最終驗證與限制

- Linux 基準（PR #14）：837 pass、51 fail、2 skip（890）。51 個既有失敗來自 Windows 磁碟/路徑、網路介面、字型/FFmpeg 等環境與既有行為，需逐案比對而非忽略新增失敗。
- 最終 Linux 整合測試：900 通過、51 失敗、2 跳過（953）；新增 63 項通過測試。逐項比較 51 個失敗檔名與測試名稱，無新增或消失。`npm run typecheck`、`npm run build`、`npm run format:check`、`git diff --check` 通過。Windows CI 仍以本輪 PR 的實際結果為準。
- 初次 Windows CI run `46277401449` 兩個版本皆 951 pass / 1 fail / 1 skip。唯一失敗為 Main-start 測試的預期 drawtext 數量寫成 2，原本的兩列提示字與兩個浮水印合計 4；已更正為同時確認 4 個 drawtext 及 4 個 `expansion=none`，並重新執行 Windows CI（應以新 head 為準）。Linux 的 FFmpeg 7.1.5 及缺少 Windows 字型無法直接代替該 Windows 整合測試。
- 真實 Windows UI/DPI、GPU、20h 完整轉檔、exFAT/跨實體磁碟、LAN、休眠/關機及真實第三方 AI/OAuth 仍需實機驗收；不宣稱零缺陷或 OS 級跨多檔原子交易。單筆未快取 cue 超過 5,000 UTF-16 字元時，明確要求先拆分，不發送、不截斷，原文 zh-TW 不受此翻譯限制；實際供應商上限仍未實測。
