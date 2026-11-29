# 第五輪六代理全流程稽核與合併（2026-11-29）

## 基準與範圍

SceneryWalker 0.88.0；以 PR #15 的 `29e5d145bee3a03759da9ac881eaf53380d16fea` 為基準。上一輪 Windows CI run `46278003002` 兩個 FFmpeg 矩陣均通過（各 952 通過、1 跳過）。本輪從已綠的基準修復實際使用流程，合併 PR 同時納入第三、四輪尚未進入 main 的修正；不更改既有 CI、分支保護或發行版本。

## 六個獨立審查面

- **A 專案與時間軸：** BGM 移除同時解除主片、片頭與最近移除記錄的參照；Save As 在佇列內驗證專案世代；具名專案每次寫入重新檢查媒體硬連結／路徑別名；空 legacy 插入防崩潰；非 undo 的來源/時長刷新同步降級已確認字幕與歷史快照；metadata 暫時失效時保留已選的影片插入範圍。12 suites 135/135 通過。
- **B 媒體與預覽：** 佇列中的 preview 與外部播放器綁定專案 context/epoch；保留實際 proxy 副檔名；探測、快取、來源刷新基於完整 stat 身分；可選持久化來源版本讓同大小同 mtime 的替換也能在重啟後被識別，舊專案安全補齊欄位；音訊試聽跨專案拒絕並強制終止取消程序。10 suites 52/52、額外 source-service 8/8、audio integration 14/14 通過。
- **C 渲染與成品：** 排隊取消即時完成，task 同步 throw 或無效 concurrency 不鎖死 pool；音訊成品探測之前 pin 檔案版本、發佈之前重新核對；拒絕被外部替換的已驗證暫存與跨卷複製來源，不二次 unlink；最終成品保護拒絕時保留暫存。實際 FFmpeg 替換注入測試由失敗轉通過；廣域 21 suites 的 14 個失敗與獨立 Linux 基準相同（Windows 路徑）。
- **D 操作工作台：** 片頭輸入 preflight、保留失敗草稿、單次操作、生命週期 guard、非同步匯入與修改互斥；YouTube 設定或 AI 結果晚回時保留人工編輯，bytes 校驗、自動流程失敗後要求人工確認。
- **E AI 與發佈：** YouTube PUT 不確定結果先用同 session status query 確認 offset，401 refresh、429/5xx、網路與終結查詢重試；正式 SRT 備份期間的外部改寫禁止覆蓋；GPT transcription 選對 JSON 格式，不使用 Whisper 專用參數；無 timestamp 模型透過既有短窗取得可歸屬的文字範圍，限於實際音訊片段。初始 3 suites 26/26、OpenAI/AI story 21/21 通過。
- **F 安全與遠端：** 遠端命令包含 expectedJobGeneration，避免舊工作頁控制新工作；拒絕舊 HTTP 回應覆蓋 SSE；已變更工作撤銷取消確認；過期 QR 不再顯示；電源倒數遇到任何新工作即取消。4 suites 33/33 通過，含 JSDOM 真實遠端 JS 操作。

## 主審查與跨組覆核

- A ↔ B：獨立實體檔案替換→新快取 key→主片／片頭字幕降級→拒絕舊 token→undo/redo→具名重開的整合回歸通過；針對來源 CAS 冪等性及舊資料遷移覆核。4 suites 68/68、另外 7 suites 38/38。
- C ↔ E：SRT 版本確認最後一次 await 後重新驗證 context 及取消狀態；YouTube retry 的遠端 offset 與範圍驗證、原子輸出等雙向覆核。
- D ↔ F：片頭匯入期間其他片段操作可覆蓋舊快照的重入問題；YouTube 偏好讀取失敗時不能自動使用可能較公開的預設 privacy，縮圖重試不可假報成功；遠端 generation、電源副作用互評。
- 主審查：YouTube 說明的實際限制為 5,000 **UTF-8 位元組**，不可當作 5,000 UTF-16 字元。依 [官方 videos 資源](https://developers.google.com/youtube/v3/docs/videos) 統一共用校驗與 UI 計量；章節採小時格式、標題換行正規化、保留整組章節及完整 hashtag，prose 以 grapheme 截短；拒絕非法標題字元、外部 AI 偽數字章節及不合法 hashtag。共用 publish rules 12/12。

## 驗證邊界

- 本機 Linux FFmpeg 與 Windows 目標不同；基準 900 通過、51 失敗、2 跳過（953），既有環境／路徑、網路權限、字型與 FFmpeg 差異不能冒充 Windows 驗證。整合結果及完整 Windows CI 應以本次 PR 實際檢查為準。
- 不假裝已實際操作所有 Windows DPI/GPU、長達 20h 的實體媒體、外接 exFAT/跨卷、LAN、受保護電源、第三方 AI/OAuth 真實帳號。來源版本用 filesystem stat，不是逐位元組密碼雜湊；舊資料的第一次補齊前無法推知過去的版本。極窄的外部 stat→rename/link 競態與跨多檔 OS 原子性不能承諾完全消除；具名專案每次儲存的全來源身分檢查也有網路磁碟 I/O 成本。無 timestamp 轉錄以音訊窗口近似時間，不宣稱逐詞精準。
- 合併門檻：同一整合 head 的 Windows FFmpeg 8.1.2 和 latest CI 全綠、無衝突、main 分支規則照常生效，合併後核對 main tree 等同實測 tree。

## 最終本機整合結果

- 最終整合 Linux suite：956 通過、51 失敗、2 跳過（1009），比基準新增 56 項通過；排序比較兩輪全部 51 個 `FAIL` 測試名稱完全相同。格式與 main/renderer TypeScript 檢查皆通過。Windows CI 結果另見整合 PR。
- C/A/B 另銜接渲染的來源版本觀察；若 source ctime/birthtime 晚於 checkpoint 建立時間，不將相同 mtime/size 誤認為可復用，成品發佈前再次確認來源版本；concat-no-clobber 8/8。
- D 最終新增片頭 5 項、YouTube 6 項操作回歸；歷史成品不載入目前專案的 AI 發布 metadata，偏好讀取失敗要求人工並以 private 安全預設，縮圖重試檢查接口與單次操作。F/D 已完成交叉覆核。E 最終 4 suites 38/38 加 AI story 10/10；E → C 4 suites 46/46。
