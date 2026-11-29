# 第三輪全專案審查與修復（2026-11-29）

## 審查基準與範圍

- 專案：SceneryWalker 素材整理 `0.88.0`（Windows 優先的 Electron / React / TypeScript 應用）。
- 審查基準：PR #12 合併後的 `main`，commit `36f19698eacc4f0c3e192a7182d2311ada79793e`，不是前一輪的未合併分支。
- 六組獨立審查：專案生命週期、渲染／續轉、Renderer、IPC、遠端／更新、AI／媒體發布。主審查負責共用規則、打包、跨組整合及測試差異。
- 直接修復可定位、可重現的問題；測試採既有行為與新增回歸案例並行。不將靜態審查或 mock 測試等同 Windows 真機驗收。

## 修復清單

| 模組         | 修復內容                                                                                                                                                                                                                                                                                                              | 主要實作                                                                                                                                             |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 專案生命週期 | 匯入取消後仍提交、並行匯入計數與順序、BGM 提交時時間軸變更、重複 YouTube 參照、來源檔外部替換／過期 metadata、另存覆寫來源／hardlink／內部 manifest、autosave journal 回滾、事件例外與偏好持久化失敗的狀態一致性。                                                                                                    | `project-store.ts`、`source-service.ts`、`bgm-service.ts`、`user-preferences.ts`                                                                     |
| 渲染與續轉   | checkpoint 原子寫入及多暫存磁碟清理、1440p 尺寸、快取檔案身份、舊 checkpoint copy-on-write、Shorts 實際 occurrence 選擇與音軌排序、裁剪／metadata 綁定同一 snapshot 避免錯配、受保護來源和縮圖不得被成品覆蓋、完成後清理錯誤不影響已成功成品；成品檔案身份自原子 finalize 交接至歷史登錄，避免被替換後誤標 VERIFIED。 | `render-checkpoint.ts`、`concat-render.ts`、`atomic-output.ts`、`insertion-audio-plan.ts`、`thumbnail-render.ts`                                     |
| Renderer     | A→B→A 過期另存回傳、片頭／正片獨立審核、dirty 人工字幕不被 AI 覆蓋、SRT 取消先於寫入、AI 草稿使用目前本機文字、背景更新衝突防護及單時間軸輸出。                                                                                                                                                                       | `App.tsx`、`SubtitleStudio.tsx`、`ShortsStudio.tsx`                                                                                                  |
| IPC 與編排   | 專案切換及直接寫入雙向互斥；同 ID 重開清除過期操作信任；預檢、續轉搬移、測速、AI 及正式字幕輸出的活動控制；關閉／更新／電源操作等待工作；SRT scope、審核版本及提交時內容驗證；前端 API → IPC → ProjectStore 序列化 CAS 比對，拒絕過期 cue-list 覆寫。                                                                 | `ipc.ts`、`ipc-activity-gate.ts`、`main.ts`                                                                                                          |
| 遠端／更新   | 遠端指令綁定實際工作世代，停止立即撤銷舊 token、QR 產生序列化、續轉預檢及同步例外、安全 preview URL 世代、導覽 redirect 驗證、更新檢查互斥、電源排程倒數與喚醒。                                                                                                                                                      | `remote-control-server.ts`、`render-command-state.ts`、`preview-protocol.ts`、`portable-update.ts`、`post-success-power.ts`                          |
| AI＋發布     | AI provider ID 碰撞、損毀舊設定 fail-closed、設定寫入原子化、完整 SHA-256 成品身份（舊 head/tail 記錄需重新確認）、媒體 probe／hash／上傳的檔案版本一致性、YouTube 分段上傳回應／取消／timeout、token 與頻道關聯。                                                                                                    | `ai-settings.ts`、`translation-settings.ts`、`player-settings.ts`、`output-history.ts`、`file-version.ts`、`youtube-upload.ts`、`subtitle-export.ts` |
| 跨模組規則   | 被裁掉的字幕 anchor 不猜測異元素，重疊已確認字幕不被草稿掩蓋；舊專案與時間線變更只降級受影響 scope 的 stale CONFIRMED；防止重複 cue ID、無效時間、重複 scope；按 Unicode grapheme 換行及避免截斷 surrogate；拒絕非有限章節時間與 prototype profile key。                                                              | `subtitle-timeline-sync.ts`、`editing-rules.ts`、`subtitle-text.ts`、`publish-rules.ts`、`render-resource.ts`                                        |
| 打包         | 由任意檔案排除表改成執行必要目錄 allowlist，拒絕本機 `.env`、金鑰／憑證、開發設定等意外打包。                                                                                                                                                                                                                         | `package-runtime-filter.mjs`、`package-win.mjs`                                                                                                      |

## 驗證方法與限制

- 原始 Windows CI：`46225416041`，FFmpeg `8.1.2` 及 `latest` 皆成功；固定版本 796 通過、1 跳過（797）。
- 在同一 Linux 容器、相同依賴及 FFmpeg 條件，先跑未修改基準全套測試：744 通過、51 失敗、2 跳過（797）。基準失敗涉及 concat integration、insertion audio、Windows 路徑、LAN 網路介面、磁碟空間、渲染估算、暫存排程與偏好遷移；應比對具體失敗案例，不可將 51 個基準失敗全部歸為新的程式缺陷。
- 子審查組各自回歸測試，對多個缺陷在原本 `main` 先紅燈，再在修復版綠燈。
- 最終整合 Linux：837 通過、51 失敗、2 跳過（890），較原始基準增加 93 個通過測試；逐項比較 51 個失敗的檔名及測試名稱，差集為空。Renderer 17 檔／169 測試全通過，TypeScript check 與 production build 均成功。建置仍有原有的大型 bundle 警告。
- Windows 主分支必須以本 PR 的 CI 順利完成為準，不能用 Linux 基準差分取代。FAT/exFAT 或跨磁碟不可覆寫的 exclusive-copy 備援仍能輸出，但因無可靠 inode 交接，成品歷史需人工確認後再發布；不是輸出失敗。
- 真實 Windows GUI/DPI、FFmpeg GPU 驅動、跨磁碟／exFAT、真實 LAN 連線、休眠與關機、第三方 AI／YouTube OAuth、超長影片及 Windows 安裝包仍須實機驗收；未宣稱零缺陷或所有功能都驗過。

## 交付與合併門檻

1. 本輪作為獨立 PR 提交，保護 `main`；不跳過規定的 `verify (8.1.2)`。
2. 兩套 Windows FFmpeg CI 綠燈後，再進行測試版人工驗收：新建／開啟／另存／無聲／字幕／Shorts／暫停與續轉／最終輸出／遠端／AI／發布。
3. 安裝包 smoke test 必須用實際打包成品，驗證資源仍可載入、啟動路徑有效且沒有開發者金鑰。
4. 後續長片及 GPU 驗收需記錄版本、硬體、輸出雜湊、來源檔雜湊、機器資源及結果，將新問題獨立追蹤，不與已修復缺陷混合。
