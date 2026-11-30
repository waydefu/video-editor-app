> 封存說明：本檔是 2026-11-30 以前的舊版 README（各版本發布紀錄，含 v0.78 之前、`docs/CHANGELOG.md` 未涵蓋的歷史）。現行 README 請見根目錄 `README.md`。

# SceneryWalker 素材整理 App

這是 Windows 剪接、預覽與轉檔 App。它可選擇及排列影片／照片、建立片頭與正片預覽、輸出最終影片並管理續轉資料；來源檔不會因預覽或字幕分析而改寫或刪除。YouTube 等上傳功能需使用者確認。只有使用者主動啟動 AI 分析時，才會送出取樣影格與背景文字；字幕視覺分析使用另外設定的服務憑證，不會自動執行付費長片分析。

## 從原始碼建立 Windows 可攜版（須提供核准音效）

`npm run build` 不需要額外音效；`npm run package:win` 會將快門音效一起封裝，必須先提供已確認授權及固定 SHA-256 的原始 MP3。請從 [Pixabay 原素材頁](https://pixabay.com/sound-effects/technology-camera-shutter-click-14671/) 確認授權並取得 `camera-shutter-click-14671.mp3`，放在 `assets/camera-shutter-click-14671.mp3`，或將環境變數 `SCENERYWALKER_SHUTTER_MP3` 設為本機檔案完整路徑。封裝器會比對 `0AC71ECABF302784F5FFB9483C2939C46B1784AA0D016A322CB6D1A0ECA07B93`；不符就拒絕封裝。此倉庫**不含音效二進位檔**，也不再依賴原作者私有磁碟路徑或舊版 Release 目錄。

建置與測試指令：`npm ci`、`npm run format:check`、`npm run typecheck`、`npx vitest run`、`npm run build`、`npm run package:win`、`npm run smoke:packaged`。CI 只執行建置與功能測試，並未自動驗證有外部素材的正式 Windows 封裝。

目前版本：v0.88.0。字幕 Review 支援目前範圍內跨影片／照片接續播放、依精確時間顯示目前草稿、左側固定焦點跟隨及右側固定預覽；Space 暫停／續播不影響文字輸入。新增可選的 AI 逐筆 KEEP/EDIT 提案與人工確認、既有 SRT 獨立匯入，以及正式 SRT 明確匯出前的備份。完整回歸 96 files／585 tests、Windows 封裝及封裝啟動檢查通過；可攜版位於 `release/v0.88.0/SceneryWalkerSourceOrganizer-win32-x64/SceneryWalkerSourceOrganizer-v0.88.0.exe`，完整驗收見 `docs/V088_SUBTITLE_REVIEW_REPORT.md`。單筆真實 OpenAI 圖片 review 受 billing/quota 429 阻擋，尚無成功 AI 提案，不能把模擬測試當作 live 成功。片頭→正片跨範圍自動接續未完成；Proxy review 採 cut 接續，不是 Final xfade 合成預覽。歷史 v0.87.0 與更早 release 保留。

v0.87.0 的字幕捲動、VIDEO_FIRST、動態模型與真實取樣紀錄見 `docs/V087_SUBTITLE_RECOVERY_REPORT.md`、`docs/VERIFICATION.md`。

以下 v0.84.0 起的段落為歷史版本紀錄；涉及當時狀態的限制與測試數值，不代表 v0.88.0 的現況。

v0.84.0 修正 v0.83「確認搬移後只重新分析、不開始續轉」的控制流程。TEMP 復原精靈會列出需要搬移的個別檔案及來源／目的地，支援手動搬移後掃描已登錄 TEMP、驗證媒體與 SHA、更新獨立 checkpoint、重新計算容量；通過後可自動呼叫續轉。若在 E:／C: 同時找到副本，只會提示重複，不會自行刪除舊檔。既有 10 個 4K level-1 MKV（約 67.547 GiB）仍保留，本版沒有實際搬動或啟動長片續轉；下游的 Base Master 及音訊處理仍屬必要步驟。實際盤點與限制見 `docs/V084_RESUME_STORAGE_RECOVERY_REPORT.md`。

已知限制：App 自動搬移大型資料尚無逐位元組速度／ETA 與只取消複製的控制；手動複製而非移動時，也尚無 App 內經確認刪除 E: 舊副本的流程，因此 E: 空間不會因保留雙份而增加。使用者應優先依精靈列出的檔案做手動搬移，並在 App 驗證及重新量測後續轉。

v0.84.0 Windows 可攜版：`release/v0.84.0/SceneryWalkerSourceOrganizer-win32-x64/SceneryWalkerSourceOrganizer-v0.84.0.exe`。EXE SHA-256：`FFD0B56900E9C569E4C2A99A7E20F1A62CAAE61AA56AF5AFCF5909750350BE7F`。完整回歸 78 files／498 tests、TypeScript、build、source／packaged smoke 通過；production dependencies audit 0 vulnerabilities，開發依賴仍有 1 個 moderate `undici`。v0.83 可攜版與正在執行的視窗未覆蓋。

v0.83.0 將新安裝的主要 E: TEMP 預設 Soft Reserve 改為 1 GiB、C: 備援 TEMP 改為 2 GiB；每槽可在轉檔頁修改並保存。從 v0.81／v0.82 標準路徑繼承的 20／30 GiB 預設值會轉成新預設，其他自訂值維持。Soft Reserve 是容量提醒而非 FFmpeg `-28`；Runtime Hard Safety 另外依新工作的預估寫入、即時磁碟空間與可寫狀態判斷。低餘量的轉檔仍有估算誤差與 Windows／Pagefile 風險，不能保證只留 1／2 GiB 就一定安全。

按「繼續上次轉檔」前會分析 E/C 容量、已完成片段與剩餘同時峰值。若 E: 無法接下一個工作而 C: 可容納，未開始的新工作改寫 C:；否則可產生最少必要的完成片段搬移提案，須使用者確認。搬移時只處理已驗證片段，先複製並檢查 size／ffprobe／SHA、保存目前 checkpoint 與內容指紋位置索引，再刪來源；碰到目的地同名檔或空間不足會拒絕，來源保留。舊 checkpoint JSON 不被改寫。轉檔頁將 App 主動安全暫停與 FFmpeg 真正 `ENOSPC -28` 分開顯示。

舊版暫存分析只在已設定與已知的 SceneryWalker TEMP 位置作有界盤點。此次本機盤點中，E: 的 10 個 MKV（67.547 GiB）仍是目前 v0.82 checkpoint 必需資料；沒有證據可安全刪除。舊版 quickbench／可重建 cache 候選也保守保留，未知檔與 partial 不可刪。本版不會自動清理舊版資料，且沒有執行任何實際搬移或刪除。54.1 GiB 舊錯誤的計算與假設搬移範例見 `docs/V083_STORAGE_RECOVERY_REPORT.md`；完整長片 Resume 仍須使用者確認空間後另行實測。

v0.83.0 Windows 可攜版：`release/v0.83.0/SceneryWalkerSourceOrganizer-win32-x64/SceneryWalkerSourceOrganizer-v0.83.0.exe`。EXE SHA-256：`00A6BA6366C533DC56EF29FC92557D02AA458297D90D7A414C995BDD30F51F24`。完整回歸 78 files／496 tests、TypeScript、build、source／packaged smoke 通過；production dependencies audit 為 0 vulnerabilities，開發依賴 audit 有 1 個 moderate `undici`。v0.82 可攜版與其正在執行的視窗未覆蓋。

v0.82.0 調查舊 v0.80 checkpoint 時，發現舊 Resume 閘門同時要求 picture/base signature 與 `projectUpdatedAt` 相符；本案兩項比較均不符。舊 checkpoint 沒有完整 Project snapshot，因此整體 VIDEO、TIMELINE、BASE_AUDIO 相容性仍為 UNKNOWN。92 筆 clip selection（Intro 25、Main 67）及 0.7 秒 transition 符合目前 manifest；59/59 個來源檔案的即時 size／mtime 與目前 manifest 一致，且修改時間均不晚於 checkpoint 建立時間。唯讀 analyzer 對照 10 個 legacy level-one ID，並通過加強後的媒體參數與 SHA 驗證，確認 10/10 段可重用（8,976,508 ms、72,527,956,978 bytes），可跳過這些首層 segments 的重編。因沒有 base partial 或 audio master，後續 Base picture、audio、mux 階段仍須執行；不能宣稱完整二十多小時成果已全部免重跑。TEMP 位置曾被舊 picture signature 納入，是相容性風險但不是本案唯一拒絕原因；YouTube 上傳設定分離於 render hash。逐欄差異與更多證據見 `docs/RESUME_COMPAT_DIFF.json` 與 `docs/V082_RESUME_RECOVERY_REPORT.md`。

v0.82.0 Windows 可攜版：`release/v0.82.0/SceneryWalkerSourceOrganizer-win32-x64/SceneryWalkerSourceOrganizer-v0.82.0.exe`，EXE SHA-256：`200227FC9F4115BBE9A32447479B74DF8E55163C8FBB3194C84513E44D03F6CA`，`resources/app.asar` SHA-256：`69295BCF91D4E2EBC6E5AF292331CDE34038FD1D1AE614D52238B9DD65E1DE49`。完整回歸 76 files／484 tests、後續介面安全修改的 focused 10/10、TypeScript、production build、source／packaged smoke 全部通過，npm audit 0 vulnerabilities。尚未啟動原專案的完整長片續轉。

v0.80.0 完成一次唯讀、copy-on-write 的舊 checkpoint 恢復驗證：可讀取並重用 10 個 level-1 segments（合計約 67.547 GiB、媒體時間約 8976.718 秒），不重編這 10 段；Base Master 仍需重跑。跨 group xfade、ASS 字幕與浮水印使這 10 段不能直接以 `-c copy` 串接，最後 audio mux 則固定沿用 `-c:v copy`。舊版已刪除的 `base.partial.mkv` 不可恢復。

本次驗證採 15 秒 disk monitor 與 EMERGENCY safe pause。v0.79 classifier 命中 ENOSPC，但舊 raw stderr 未保存；曾記錄的 E: 144.45 GiB free 是刪除 partial 後的過時快照，UI 另曾顯示「建議再清 20 GiB」的錯誤提示，但沒有執行該清理，因此實際 E: 最低可用空間未知。基準回到既有 QSV GQ25：30 秒 bounded 測試的 SSIM 下降，故不採用該方案；本機 NVENC runtime 不支援，實際路徑為 QSV encode／CPU filter，慢速瓶頸約 0.10–0.115x。尚未跑完整長片，不宣稱已成功加速。

本版紀錄的 74 files／459 tests、typecheck、production build、audit 與 source／packaged smokes 均通過；若日後重跑，數字與結果仍以新產出的證據為準。
Windows 可攜版位於 `release/v0.80.0/SceneryWalkerSourceOrganizer-win32-x64/SceneryWalkerSourceOrganizer-v0.80.0.exe`，SHA-256：`2445347DC1F96D24A4B463C6CB669F0C0BEF9FA2607BA27D0E40E6BD853B93FC`。

v0.81.0 的新轉檔預設優先使用 E: 的 Render TEMP；E: 無法容納下一個完整工作、不可寫或離線時，才改用 C: 使用者 TEMP 下的 SceneryWalker 資料夾。兩槽均可在轉檔設定中改位置與優先順位；E: 至少保留 20 GiB、C: 至少保留 30 GiB。切換只影響尚未開始的工作，完成片段記錄各自絕對路徑，可從 E:／C: 混合讀取並續轉；不搬移或鏡像既有片段。Proxy、字幕與音效試聽新快取也依同一順位選址，舊 App Data 快取仍可讀。成品位置始終獨立指定，若與 TEMP 同磁碟，預檢會合計兩者需求。舊 v0.79 恢復資料維持唯讀，v0.80 完成成果可用獨立 checkpoint 沿用；改 TEMP 不應觸發畫面重編。短片跨 E/C 串接與換槽續轉已驗證；尚未以完整 1 小時 40 分專案跑完，長片峰值與所需空間仍以實際轉檔監測為準。

v0.81.0 Windows 可攜版：`release/v0.81.0/SceneryWalkerSourceOrganizer-win32-x64/SceneryWalkerSourceOrganizer-v0.81.0.exe`，SHA-256：`1042FECB2A3FB52F16A4B812F1D81EB6F9941DE6D4EED83BDF5734DD5F0875C6`。首次長片轉檔前，請在「產出串連預覽／轉檔前預估」確認兩個 TEMP 位置和成品磁碟的即時可用容量；C: 約 75 GiB 可用時，扣除 30 GiB 系統保留後，只有約 45 GiB 可供備援工作，不能把 E+C 當成單一超大暫存磁碟。

v0.79.0 修正「產出串連預覽」選擇 Render TEMP 後沒有真正保存的問題。選擇或驗證可寫資料夾後，偏好會原子保存；重開 App、轉檔前估算與新建立的 render work root 都會讀取同一路徑。已存在的 checkpoint 仍保留原 work root，不會在切換 TEMP 時搬移或失效。

v0.78.0 將「精彩片頭」左側片段清單改為 compact thumbnail rail：影片與照片沿用 v0.77 的 first-valid-frame／單張 JPEG lazy cache，片段范围改变时会按 `assetId + IN/OUT` 重新取图，拖曳排序仍以稳定 segment ID 绑定，不会让缩图或 Audio 状态串位。常用的预览、裁切、原音、BGM、SFX 与移除集中为带状态的 icon toolbar，排序、影像分析／字幕与缩图重载收进 More；详细裁切与 Audio 仅在需要时展开。每个来源最多保留 64 组 Intro 小缩图 cache，避免反复微调范围无限累积 SSD。

v0.77.0 收斂 Render Resource Architecture：三種資源模式共用同一份實際專案估算，預估同時納入 render TEMP、可回收中繼、持久畫面 master、音訊暫存、最終輸出、mux overhead 與安全餘量；完成 downstream 驗證後才依依賴關係回收中繼，保留 checkpoint／resume 所需的 durable master。Intro 縮圖改為首個有效影格才建立並以來源 fingerprint／範圍／版本快取，避免開啟專案時一次解碼整批素材。v0.77 的 Windows 封裝與測試紀錄會在完成驗證後更新於本節。

v0.76.0 封裝驗證已完成：73 files／447 tests、TypeScript、production build、Electron source／packaged smoke 與 npm audit（0 vulnerabilities）通過。可攜版 EXE 位於 `release/v0.76.0/SceneryWalkerSourceOrganizer-win32-x64/SceneryWalkerSourceOrganizer-v0.76.0.exe`，SHA-256：`1FD6A1F1B3EA0158A51BA2795BD5869C3D83DC6E5E35C627DD80073177797DBC`。

## v0.76 Render 效能與磁碟可靠性

- 實際 v0.75 失敗為 `-28 ENOSPC`：同一 `C:` 同時承擔中繼、partial、base master 與最終輸出，舊預估又以成品碼率低估 QSV GQ18 中繼。v0.76 改成逐磁碟峰值估算，納入中繼、同時 partial、音訊 TEMP、最終輸出、mux overhead 與 `max(20 GiB, remaining × 20%)` 安全保留。
- Render TEMP 可在轉檔頁指定其他可寫磁碟；預估、Runtime Monitor 與 checkpoint 都使用該實際路徑。執行中每 30 秒更新 TEMP／輸出磁碟，接近臨界值時停止排入新工作並在安全邊界保存 `PAUSED_DISK_SPACE`，不再等磁碟歸零才被動失敗。
- Resume 顯示前先核對完成片段的實體檔與大小，正式重用前再做 ffprobe／SHA-256。2026-09-18 的 05:57:13 舊工作只剩 JSON、實體片段已遺失，因此不能直接沿用；v0.76 會誠實標示並重建缺失片段。
- Normal／High Speed 從單一 FFmpeg 工作開始，只有前一波實測 throughput 提升且 CPU／GPU／RAM／Commit／SSD 有餘裕時才提高 concurrency；十輸入 1440p xfade 實測 2 jobs 只比 1 job 快約 4%，不再預先以兩個工作放大 OOM／ENOSPC 風險。
- 相容來源在 Normal 也會嘗試 QSV hardware decode；180 秒 4K→1440p 受控長測由 `171.72 s / 31.45 fps / 1.05x` 改善到 `162.33 s / 33.35 fps / 1.11x`，wall time 降低 5.47%。CPU filter 仍是主要瓶頸，沒有宣稱達到成熟 NLE 的專有 GPU composition 效能。
- 此機器的 NVENC runtime 因驅動 API 版本不足而不可用，實際高速路徑是 H.264 QSV。GQ22 雖節省約 38% 中繼空間，但品質指標低於 GQ18，因此正式預設維持 GQ18；沒有以降低畫質冒充效能改善。
- 中繼容器改用 MKV 以降低缺少 MP4 trailer 時整段無法恢復的風險；完整 FFmpeg integration 與額外 A/V timebase 驗證通過。跨批次 xfade、ASS 字幕與浮水印仍需 final picture pass，所以沒有不安全地強制全片 `-c copy`；只改 Audio 時仍沿用既有 video stream copy。

## v0.75 片頭／正片 Audio 分區與片段四軌開關

- 正片每個網格片段新增精簡的「原音／配音／BGM／SFX」四軌開關，舊專案與新素材四項預設全開。關閉配音或 BGM 不會靜音素材人聲；目前沒有獨立配音檔時，配音開關只保存為未來 voice track gate。
- 片頭與正片 UI、轉出摘要明確分區，但 Preview、Proxy、放大預覽與 Final 仍讀取同一份 canonical Audio Plan。片頭列改用細分隔線、留白與 compact controls，提高同畫面資訊密度。
- 「正片即將開始」提示音歸屬正片 SFX，預設開啟 0.65 秒，可設 0.10–3.00 秒或關閉。WebAudio 試聽與 FFmpeg 使用相同雙音頻率、延遲、增益與時長規格；提示音是 deterministic synthetic cue，不依賴品牌或外部授權素材。
- 原音 gate 只作用於該片段的 canonical timeline 範圍；Voice、BGM、SFX 各自獨立。BGM gate 關閉時採 25 ms 邊界平滑，歌曲播放頭仍繼續前進，下一片段重新開啟時不從 0 秒重播。Main-start cue 使用獨立的全域 Main gate，不會被任一片段 SFX gate 誤關。
- Picture/base master 的 signature 排除上述 post-audio 設定；只改四軌開關、正片提示音或全域 BGM 時，沿用已驗證畫面 master，Final post pass 固定 `-c:v copy`，只更新音訊 hash，不重編影片畫面。
- manifest 升級 schema 21；v0.74 的 per-instance SFX/BGM 設定完整保留，新增 gates 補為全開，正片提示音補為 ON／650 ms。

## v0.74 每次插入素材的 SFX／BGM 連續時間線

- 正片安插與片頭共用同一個「插入素材音訊」控制。每次照片出現預設啟用相機快門 SFX；每次影片預設關閉 SFX。同一來源重複使用時，每個實例可獨立設定並隨專案保存。
- SFX 與 BGM 是獨立勾選項，可單獨開啟、同時開啟或都關閉。BGM 以穩定 track ID 指定「不使用／第 1 首／第 2 首…」，SFX 不會中斷、重啟或靜音 BGM。
- 連續相鄰素材若使用同一首 BGM，會合併成一個連續播放範圍；照片、影片與沒有原音軌的影片都使用同一 Project Timeline。曲目改變或設為不使用時才在邊界切換／停止，並套用保守 Fade。
- BGM 比連續範圍短時會循環。一般範圍使用有限次數的真實 audio acrossfade；極端短素材為避免 filter graph 失控，會改用有界接點平滑並顯示警告。
- 總體預覽與片頭 proxy 預覽重用相同 Audio Plan，同一時點可同時聽到來源音、BGM 與 SFX，不重編 proxy 影片。Final 先保存不含 insertion audio 的 MKV+FLAC 畫面／基礎原音 master，再以一次 post pass 完成 mix 與 Original／Enhanced／Virtual 5.1；影片固定 `-c:v copy`。
- 每專案保留最近 1 份可重建 master，經 size、SHA-256、duration、codec 驗證後可跨 App 重開復用。轉檔頁 SSD 預估包含這份容量，也可由使用者確認後單獨清理；只改 SFX/BGM/DSP 不再重編影片。
- 「串接／轉出」確認區直接顯示 Final 使用的每筆插入實例與合併 BGM range：片頭／正片、照片／影片、開始、長度、原音軌、SFX 名稱、BGM 曲目／範圍／連續性／Loop／Fade。
- 舊專案自動遷移到 manifest schema 20：照片明確關閉快門的選擇會保留；沒有 instance 音訊欄位的照片按舊快門選擇補值，BGM 不會自動憑空開啟。既有非安插靜音影片 `dubWithBgm` 保持原邏輯，安插實例只由新設定控制。

## v0.73 QSV 直式模糊填边与成功后电源动作

- 修正 `VID_20260718_090633.mp4` 在长片高速分段转档时，中央直式画面正常、右侧模糊背景却出现绿色色度块的问题。实际坏片确认只污染 blurred-fill 背景支路，不是播放器或来源调色。
- 需要 Display Matrix 旋转且要产生模糊填边的输入改用稳定 CPU decode＋既有单次 orientation normalization，之后仍可使用 QSV hardware encode；其他安全素材继续使用硬体 decode。所有 hwdownload frame 在 split／boxblur 前固定转成 planar `yuv420p`。
- Preview、Proxy、segment 与 final 仍共用逐素材 orientation resolver；没有对全部 9:16 强制旋转。orientation/cache/checkpoint signature 已更新，旧坏中继不会被 Resume。
- 输出页新增预设关闭的成功后电源动作，可选择「转档完成后」或「YouTube 官方 API 上传成功后」，以及关机／Hibernate／Sleep。只有最终档案验证或实际上传（含已要求的缩图）成功才触发。
- 成功后显示可取消的60秒全局倒数。转档、续转、上传或缩图重试期间继续使用 Windows 防睡眠保护；新工作会取消旧倒数。失败、取消、暂停、上传失败、缩图失败都不会触发。
- 关闭 App 时若仍有倒数，确认视窗会明确告知；确认关闭会明确取消倒数，不会静默遗失。完整安全边界见 `docs/adr/0066-qsv-blurred-fill-and-post-success-power.md`。

## v0.72 Display Matrix 方向修正

- 影片方向先由 coded width/height 與 ffprobe Display Matrix 建立 canonical visual orientation，再進入 16:9／9:16 scale、crop、pad 或模糊背景。
- QSV、CUDA 與 software decode 均關閉隱式 autorotate，再由同一 resolver 只套一次 0／90／180／270 修正；不會把所有直式影片固定旋轉 90 度。
- Thumbnail、Proxy、Intro、Main、Shorts、Segment 與 Final 共用同一方向規則；正規化輸出不帶額外 rotation matrix，避免播放器重複旋轉。
- v0.72 不重用舊方向演算法的 render checkpoint 或 preview cache。完整根因與命令差異見 `docs/adr/0065-canonical-display-matrix-orientation.md`。

## v0.71.0 字幕單筆位置與 60 字行寬

- 字幕每行手動寬度統一放寬為 6–60 字；中文 12、英文／中英混合 20 的自動預設保持不變。
- 每筆字幕新增獨立「位置」控制，可用滑鼠／觸控的上、下、左、右按鈕，或鍵盤方向鍵微調 1%；按住 Shift 調整 5%。X／Y 會立即顯示並保存。
- 位置以輸出畫布百分比保存，並由字幕頁 Preview 與最終 ASS 燒錄共用相同換算；橫式／直式及 1080P／1440P 不會各自使用不同座標。
- 「恢復中央／全域高低位置」會移除單筆覆寫，讓舊字幕與全域字幕高度設定繼續照原本方式運作。SRT 本身不支援絕對位置，因此只輸出標準文字與時間。

## v0.70.0 iPhone Remote Control／Proxy 即時音效預覽

- Windows App 可按「iPhone 遠端」按需啟動 lightweight local server；只綁定單一私人 LAN IPv4，顯示 IP、臨時 port 與 QR Code。iPhone Safari 掃碼即可使用直式大按鍵介面，不需安裝原生 iOS App。
- 手机显示 Project、Progress、实际 Elapsed、ETA、Current Segment、CPU、GPU Encode、RAM、SSD、Encoder、Resolution、Render Mode、Audio Mode 与最新错误。REST command + SSE snapshot 共用 Main 的 `RenderCommandState`，断线或 Safari 进入背景不会中断 FFmpeg。
- Start 只接受 Windows 端已选择输出位置并按「准备 iPhone 远端启动」的 job；Remote 没有文件系统或 FFmpeg process 权限。Pause 是 cooperative checkpoint boundary pause，先显示 PAUSING；Cancel 需要手机确认与 server 单次 nonce。
- QR secret 位于 URL fragment、十分钟且只能使用一次；兑换成 HttpOnly SameSite=Strict session cookie + CSRF token。另有 exact Host/Origin、私人来源 IP、rate limit、session expiry、CSP/no-store。不会默认暴露 Internet；未来外网只建议 VPN／Tailscale，不做 port forwarding。
- Audio Processing 页面可选择任一含音轨影片，复用现有 H.264 Proxy Video，并从当前播放头建立约 20 秒高品质来源音讯 cache。调整 Stereo Width、Surround/LFE、低频／人声 EQ 后 debounce 重新产生；A/B 在同一 playhead 切换，漂移超过 120 ms 才校正。
- Virtual 5.1 在双声道设备仍使用明确标示的 5.1→Stereo compatibility monitoring；Final 维持真正 5.1。Preview cache key 含来源 fingerprint、timeline revision、range、DSP profile/version，采用 atomic partial、latest-request-wins、七天 TTL 与 2 GiB LRU；不用于 Final Output。
- 完整決策見 `docs/adr/0063-lan-remote-control-and-proxy-audio-monitoring.md`。

## v0.69.0 Audio Processing

- 輸出頁新增 `Original Stereo 2.0`、`Enhanced Stereo 2.0`、`Virtual Surround 5.1` 與受限的「保持原始多聲道」。UI 不以未授權品牌名稱包裝一般 codec 或 Upmix。
- Enhanced Stereo 保持 2.0，Natural 預設只做保守 mid/side 寬度、輕微 EQ、LUFS 與 Peak Protection；不以強延遲製造容易相消的假寬度。
- Virtual 5.1 明確建立 `FL FR FC LFE SL SR`：Center 使用左右共同成分，Surround 使用差異成分與短延遲／頻帶限制，LFE 使用 L+R 並以 80–120 Hz low-pass；Natural 預設避免過強後方與低頻。
- 5.1 可選 AAC／AC-3／E-AC-3；YouTube 預設為 AAC 5.1、48 kHz、384 kbps。Virtual 5.1 是 Stereo 演算法模擬，不等同原生錄製 5.1。
- 完整畫面先沿用既有轉場、字幕、浮水印、BGM、無聲素材自動配樂與 Resume 流程；空間音訊隨後獨立處理，並用 `-c:v copy` 重新封裝，因此不會再次 Encode 已完成的影片 frames。
- A/B 試聽使用最多 20 秒的唯讀來源衍生 cache；Virtual 5.1 在雙聲道設備上提供明確標示的 5.1→Stereo 相容性監聽（不是 HRTF/binaural）。Meter 的 LUFS／Peak／Clipping 來自實際 FFmpeg ebur128/astats 分析，Virtual 另顯示實際 FL／FR／FC／LFE／SL／SR 六聲道 Peak。
- 「保持原始多聲道」第一版只開放單支原生多聲道影片的時間段輸出，以 video/audio stream copy 保留。多片段、轉場或混合 BGM 無法在不改變內容的前提下 bitstream preserve，會明確阻擋而不會靜默壓成立體聲。

## v0.68.0 本輪完成

- 實際 FFmpeg PID 出現後才開始 monotonic 實際耗時計時；預檢與人工確認不計入，但分段 wave、記憶體等待與 final concat 間的等待都連續計入本次執行。
- 轉檔畫面每秒本地刷新 `已耗時 HH:MM:SS`，並與既有 `預估剩餘 HH:MM:SS` 分開。完成、失敗、取消分別顯示總耗時或本次耗時；Resume 另列累積總耗時。
- 每五分鐘以及 terminal 狀態保存 monotonic elapsed。Resume 沿用之前 finalized attempts；Crash 僅恢復到最後持久 heartbeat，不把 App 關閉或電腦關機後的時間誤算進轉檔。
- 可續轉狀態保存在 App userData 的 `projects/render-state/<projectId>.render-state.json`；所有三種 terminal 狀態另寫 `<renderId>.timing.ndjson`，即使人工取消清除 checkpoint 仍可查閱。
- 完整決策見 `docs/adr/0061-actual-render-elapsed-timing.md`。
- Windows 可攜版：`release/v0.68.0/SceneryWalkerSourceOrganizer-win32-x64/SceneryWalkerSourceOrganizer-v0.68.0.exe`；SHA-256 `DF87C3894664C0707CF97C88CAA13335600C527D8EBC0F695EEAD1AC9DBC40FD`。

## v0.67.0 本輪完成

- FFmpeg encoder／decoder 以短片真正啟動測試建立硬體／driver／FFmpeg fingerprint profile。不可用的 NVENC 不會被推薦或靜默改成 CPU；H.265 CPU 明示顯著較慢。
- 本機 `h264_nvenc`、`hevc_nvenc` 均因 driver NVENC API 13.0 低於 FFmpeg 8.1.2 所需 13.1 而失敗；Intel `h264_qsv`、`hevc_qsv` 通過，因此高速預設為 H.264 QSV。
- Normal 由兩個工作起步並依 RAM／Commit／CPU／GPU／SSD／throughput 逐波測試 3、4；高速模式可由 profile 的三個工作起步。
- ETA 在 30 秒 warm-up 後用 FFmpeg `speed=x` EMA 平滑校正；監控新增 GPU Compute、VRAM 與 Current ETA。
- SSD 保留 1 GiB 防毀檔硬門檻，另以 `max(20 GiB, 磁碟容量 5%)` 做可確認後繼續的建議安全餘量。
- 完整決策見 `docs/adr/0060-runtime-probed-render-pipeline.md`；同專案短 benchmark 見 `docs/BENCHMARK_V067.json`。

## v0.66.0 本輪完成

- 先核對實際 command：既有 Normal 已使用 Intel QSV `hevc_qsv`／`h264_qsv` 硬體編碼；主要瓶頸是 CPU decode、CPU `fps/scale/blur/overlay/zoompan/xfade`、多層中繼與重複正規化，不是 RAM budget 沒填滿，也不是再次更換 encoder。
- 新增高速轉檔模式：相容的 H.264／HEVC 來源可嘗試 QSV decode，再以 `hwdownload` 安全接回既有 CPU filter；硬體／driver／filter 不相容時自動回退 CPU。照片與 MJPEG 直接使用 CPU decode。
- Adaptive concurrency 同時檢查 CPU、GPU、Available RAM、Commit 與 SSD headroom。接近門檻暫停新工作，壓力過高降低下一 wave；只有實測吞吐改善至少 3% 才由 1–2 逐步升至 3–4，無改善即回退。
- 第一層已正規化到所選 1080P／1440P／4K；後續 reduction levels 不再重跑 fps/scale/pad/audio normalize。Final 因 xfade、字幕、浮水印、BGM 與 limiter 必須 filter/re-encode，不能在內容相同前提下改為 `-c copy`。
- UI 新增 Encoder、Decoder、CPU、GPU Encode/Decode、RAM、FPS、`speed=x`、Current Jobs、SSD read/write 與 TEMP/working usage；ETA 依 FFmpeg 實際 speed 動態校正。
- 完整決策見 `docs/adr/0059-bottleneck-aware-high-speed-render.md`。

## v0.65.0 本輪完成

- 一般轉檔不再採固定 RAM 峰值；依 Total RAM、Available RAM、CPU/GPU 即時負載建立安全預算。24 GB 機器至少保留 6 GB，32 GB 以上至少保留 8 GB；條件足夠時採 10／14／18 GB 階段，不會為了湊 18 GB 耗盡系統餘量。
- RAM 預算用於獨立中繼片段的平行處理，不增加無效 frame buffer。單一 FFmpeg 最多 10 個視覺輸入，完成一批即結束 process 並釋放 decoder/filter/encoder 記憶體。
- 一般模式先保守啟動 1–2 個工作；每批完成後以實際片長／耗時 benchmark 判斷吞吐量。只有改善至少 3% 且 CPU、GPU、RAM 仍有餘裕才增加一個工作；壓力升高時讓目前工作完成，再降低下一批 concurrency。
- 轉檔畫面與持久 diagnostic log 顯示 CPU、GPU、總／可用 RAM、FFmpeg RAM、目前工作數、FPS、speed 與 SSD 讀寫吞吐；估算卡也會顯示各模式平行工作上限。
- 只調整資源排程；時間線、字幕、配樂、轉場、構圖及最終輸出內容維持既有 pipeline。

## v0.64.0 本輪完成

- 依 Windows Event ID 2004 找到 `-12 Cannot allocate memory` 根因：FFmpeg 曾提交約 45.86 GiB，逼近本機 RAM＋Pagefile 約 50.44 GiB Commit Limit；C 槽約 74 GiB 可用並非主因，FFmpeg 也是 64-bit。
- 一般模式不再無上限建立巨大 filter graph。兩種模式都依即時可用 RAM 採 bounded stages：低記憶體每批 3–6 個，一般模式較大但最高 16 個；保留 `max(4 GiB, Total RAM × 18%)`，並調整 filter／encoder threads。
- 轉檔前顯示 RAM、App／其他程式、Pagefile、Commit、TEMP／輸出磁碟與兩模式估算；RAM／Commit 以橘紅警告並可確認繼續，SSD 低於 1 GiB 安全餘量才阻擋。執行中顯示 current segment、RAM、FFmpeg、工作檔與剩餘時間。
- 中繼片段以 size、duration、codec 與 SHA-256 驗證後持久保存。失敗、App 關閉或 Windows 重啟可續轉；只有 final concat 失敗時，不會重新 encode 已完成片段。人工取消仍清理本次 checkpoint。
- 新增 1080P 與 1440P（2K），新安裝預設 1080P。橫式為 1920×1080／2560×1440；Shorts 直式為 1080×1920／1440×2560。解析度同步進入 Preview Canvas、字幕、早期 normalization、RAM／SSD／檔案大小／時間估算。
- UI 建立共用藍色 Primary、紫色模式／選取、粉色點綴、橘色警告、紅色危險與灰色 Disabled tokens；補齊 hover、pressed、focus、loading、selected、reduced-motion 與窄視窗排列，維持專業深色影音工具風格。

## v0.63.0 本輪完成

- 「產出串連檔案」把原本單一勾選改為兩個明確模式：預設的低記憶體分段轉檔，以及一般單次轉檔。切換只改 FFmpeg 工作方式，不改來源選擇、時間軸、轉場、字幕、配樂、浮水印、畫布或最終 codec。
- 兩種模式的 SSD 工作空間、RAM 峰值、時間、同時載入數與分段工作數會一直並排顯示，不必先切換。估算會讀取目前選用片段的來源解析度、FPS、codec、片長、照片與插入素材數，再結合目標解析度／codec、0.3–0.7 秒轉場及實際六輸入遞迴分段策略。
- SSD 估算依實際 partial 成品與各層 H.264 中繼檔「產生新檔、驗證、再刪舊檔」生命週期計算尖峰；RAM 依同時開啟的解碼器、來源／輸出 frame buffer 與 filter graph buffer 推估。畫面會讀取目前輸出磁碟空間及系統可用／總 RAM，接近或超出時標橘／紅色提醒，但不鎖住模式選擇。
- 真正開始轉檔前仍會以當下磁碟狀態重算所選模式；低於既有 1 GB 安全保留才會阻擋，RAM 警告本身不會禁止使用者執行。

## v0.62.0 本輪完成

- 字幕頁與 ASS 成片共用 854×480 字級基準、每行字數解析、Microsoft JhengHei、外框／陰影縮放與精確垂直百分比；預覽不再把位置簡化成上／中／下三段。單筆及批次行寬上限由 40 提高為 60。
- 片頭影片／照片的人工秒數與 IN／OUT 不再被 3–22 秒建議範圍截回；超出時只顯示橘色提醒，預覽與輸出均保留使用者選定範圍。只保留來源邊界與 0.1 秒編輯步進；極短片段若短於所選疊化需求，會在轉出時明確要求調整其中一項。
- 網格放大預覽改用與正片輸出相同的 16:9 Canvas。橫式素材等比置中、空白補黑；直式素材等比置中並使用同來源放大模糊背景。共用判斷函式也供 Shorts 9:16 Canvas 使用，未改變既有 FFmpeg 成片構圖。
- 網格的「串聯後」時間直接取自正式 Timeline plan，插入的影片／照片歸回主片段計算，同時顯示素材合計、插入時長及扣除疊化後的實際成品區間；總長與後續片段起點沿用同一資料來源。

## v0.61.0 本輪完成

- 「產出串連預覽」新增預設勾選的低記憶體分段轉檔。大量素材不再一次建立超大型 FFmpeg filter graph，而是每批最多 6 個畫面輸入、逐層合併，最後才一次套用字幕、浮水印、配樂與所選 H.265／H.264 成品格式；可降低 `Cannot allocate memory (-12)` 再發風險。
- 分段暫存放在選定輸出旁的單次工作資料夾，成功、失敗或取消都會清除；轉檔前預估會另外列出暫存空間。這個模式比較省記憶體，但會增加暫存磁碟空間與轉檔時間，仍須遵守至少保留 1 GB 的既有阻擋規則。
- 「片頭＋正片串接」移到設定最上方；有已確認片頭時預設勾選，仍會先顯示既有的「正片即將開始」提示頁設定，使用者可取消只輸出正片。
- 正片新增預設勾選的「YouTube 全自動上傳」。啟用時固定使用已連線的 YouTube 官方 API，預設不是兒童內容並套用完整播放／縮圖／標題／說明／章節／頻道／觀眾／可見度檢查，60 秒倒數後自動執行既有的最終上傳動作。
- 全自動模式不是模擬 Chrome 滑鼠點擊；若帳號／頻道不符、OAuth 未連線或發布素材驗證失敗會停止，不會猜測或繞過 YouTube。預設可見度仍為不公開，取消全自動後可改用原本 Chrome＋檔案總管拖放。

## v0.60.0 本輪完成

- 字幕沒有單筆覆寫時，中文預設每行 12 字，英文或中英混合預設每行 20 字。每一筆字幕旁新增「行寬」視窗，可用數字欄位的 ↑／↓ 或直接輸入 6–60；保存只影響該 cue，也可恢復語言自動預設。
- 字幕頁預覽、SRT 匯出與 MP4 ASS 燒錄共用單筆行寬解析，避免畫面預覽與成品斷行不同。舊專案 cue 沒有新欄位時自動相容。
- 網格卡與放大預覽對每支影片顯示預設勾選的「偵測無聲時自動配樂」。轉出前以 FFmpeg 對實際選用 IN／OUT 執行唯讀音量量測；沒有音軌或最大音量不高於 -50 dB 才視為無聲，照片完全忽略。
- 自動配樂只使用配樂頁清單第一首，沿用該首的音量與淡入淡出，並只鋪在被判定無聲的片段輸出範圍。取消單片勾選或在產出頁停用配樂時不會自動加入。
- Manifest schema 升級為 18；v0.59 與更舊專案讀取後安全遷移，來源影片、照片、MP3、既有輸出及 v0.59 release 不改寫。

## v0.56.0 本輪完成

- 字幕清單每一列都在文字框旁提供「確認、刪除、上移、下移」；文字框維持原生游標，可直接點在任意字元位置修改，不會被整列選取攔截。
- 按單筆確認後，該列目前的文字、頭尾時間與確認狀態會立即寫入專案，不必再到頁面底部批量保存。逐筆強制校對也改為成功保存後才前進下一筆。
- 全部確認、全部取消確認、Shift 複選確認／取消確認亦改為操作後立即保存；單筆與批量刪除繼續保留安全確認，並只移除 manifest 字幕項。
- 上移／下移會交換同一片頭或正片範圍內相鄰兩筆的時間及來源位置，立即保存，並把兩筆改回待確認，避免字幕內容換到另一個畫面後仍被誤標為已審核。
- 底部保留「保存未確認修改」作為人工修改文字或時間後尚未按確認時的安全備援；已按確認的字幕不依賴此按鈕。

## v0.55.0 本輪完成

- 後續 Windows 可攜版 EXE 檔名固定帶版本，例如 `SceneryWalkerSourceOrganizer-v0.55.0.exe`，即使單獨複製到別處也能辨識版本。
- App 內的小型確認視窗會把鍵盤焦點與 Windows 滑鼠游標移到安全預設按鍵；關閉 App 時固定停在「繼續剪輯」，不會停在「確定關閉」。Windows 若阻擋游標定位，鍵盤焦點仍保留。
- 字幕頁每一筆改用該字幕對應的短區段 H.264 Proxy，不再為了一筆字幕先轉完整 4K／HEVC 影片；同一段重看會命中已驗證快取，且來源影片保持唯讀。
- 「強制重新校對」會先依目前片頭／正片順序、IN／OUT 與 0.3／0.5／0.7 秒疊化重新對位，再逐筆顯示 Proxy，詢問「一致，確認並下一筆」或「不一致，修改文字／時間」。這是人工畫面校對，不會假稱 AI 已判定內容一致。
- 片頭手動加入影片、照片或局部放大片段時，不再重新平均分配既有片段，也不再自動增加片頭目標時間。空間不足時會停止並提示先由使用者調整，不會暗中改掉原有時間。

## v0.54.0 本輪完成

- 正片、片頭、固定片段及 Shorts 轉檔新增預設勾選的「人聲／突發聲音保護」。來源音訊先套用既有手動音量區段，再由 1–4 kHz 本機聲學偵測驅動平滑 sidechain 包絡線；最大自動壓低可設 3–6 dB，預設 6 dB。
- 預設保留遠處人群嗡嗡聲、市集叫賣與腳步／微弱招呼等場景自然聲：以較高觸發門檻及較慢 45 ms attack／500 ms release 避免過度抽吸。可另開關 1–4 kHz EQ 衰減，預設 -1.5 dB。
- 最終混音使用 Compressor 加可調 Peak Ceiling Limiter，預設 -1 dB、可選 -2 dB；所有處理只寫入本次新 MP4，不修改來源影片、原始音軌或 MP3。
- 聲學偵測不會上傳音訊，也不會理解談話內容；它不能百分之百分辨私人談話、笑聲、哭聲、叫賣或同頻自然聲。輸出頁明示這項限制並要求完成後人工播放複核。
- 「產出串連預覽」的 MP3 配樂新增片頭／正片兩個可複選範圍。只選片頭時，配樂會在「正片即將開始」提示頁之前至少 1.5 秒平滑淡出；只選正片時，配樂時間線會移到提示頁結束後才開始。未串接片頭時只套用正片選項。
- 片頭／正片片段秒數、IN／OUT、排除範圍、插入位置、素材順序或疊化秒數改變時，字幕依穩定片段 ID、素材 ID 與來源內時間逐筆重新映射。無法安全對應時保留原文字與時間但改為待確認，不會靜默刪除或猜到其他畫面。
- 字幕頁新增「強制重新校對」：選定片頭／正片範圍後，可把所有未排除字幕一次改回待確認，再逐筆播放核對畫面、文字與頭尾；操作前有確認提示，且不會任意重設字幕時間。

## v0.53.0 本輪完成

- 「產出串連預覽」頁頂端新增正片／僅片頭選擇。選擇片頭時只使用目前已確認的片頭片段，不混入正片；解析度、GPU／CPU 編碼、配樂、浮水印、容量預估與安全輸出流程保持一致。
- 僅片頭完成後可直接使用預設的 Chrome＋檔案總管拖放交接，或第二選項 YouTube 官方 API，上傳為不公開測試。片頭測試不會自動帶入整支正片的 AI 標題、章節或縮圖，以免發布資料錯配；仍須由使用者做最後確認。
- 自動片頭頁的「產出 Intro 預覽」新增永久嵌入字幕勾選；只使用字幕頁中已確認且時間線最新的片頭字幕。沒有字幕或片頭順序已改變時會明確阻擋啟用；取消勾選仍可繼續輸出無字幕版本。
- 字幕頁的字級定義統一為 480p 預覽基準。第一語言在串連／片頭輸出頁會顯示並修改同一份字幕預覽字級與位置，360p／720p／4K 依畫面高度等比例換算；第二翻譯語言仍保留獨立的 1080p 字級與位置。
- 字幕時間線使用轉場後的片段起點建立 ASS，修正連續片段有 0.3／0.5／0.7 秒疊化時，後段字幕與畫面逐段漂移的問題。

## v0.52.0 本輪完成

- 正片素材拖曳、上下移動、排序或在前後／中間插入照片與影片時，App 會先找出字幕所屬素材與來源內時間，再依新順序同步更新字幕順序、開始與結束時間。
- 片頭片段拖曳、上下移動、新增、移除或恢復時使用同一套字幕同步規則；同一來源重複出現在片頭時，以穩定的片頭段落 ID 分辨，不會把字幕移到同來源的另一段。
- 專案 manifest schema 升級為 17，保存目前疊化秒數 0.3／0.5／0.7。字幕頁、AI 素材分析、片頭代理、發布章節與轉檔頁共用同一份轉場後時間；改變轉場秒數本身也會重算後續字幕位置。
- 可可靠對應的字幕會保持已確認；舊字幕若沒有任何可判定的素材／時段，會保留文字與原時間並改成待確認，不會靜默刪除或猜到其他畫面。相鄰已確認字幕因疊化產生交疊時，會先縮短前一筆；無法安全縮短才改成紅框待確認。
- 字幕清單的每一格都有可直接點入的文字編輯框；滑鼠可在字間定位游標，方向鍵、選取及輸入維持原生文字操作，不會被卡片選取或 Delete 快捷鍵攔截。左側編號按鈕專門負責單選／Shift 連續複選。
- 介面顯示設定在原本 16／18／20／22 px 之外新增「超大 24 px」與「特大 26 px」，設定即時套用並保留到下次開啟。
- 素材分析頁移除 Google Lens 人工貼回流程，改為 Gemini 圖片／物種分析。照片預設選 Gemini；影片仍可指定一個或多個影格。App 只送出單張衍生低解析影格，要求 Gemini 辨識可支持的物種、常用中文名、物品與場景，再回傳可修改的繁體中文短字幕；不送完整原始影片。
- Gemini 使用「AI 帳號／故事設定」中由 Windows 安全儲存加密的既有 API Key。沒有金鑰時會在分析前明確阻擋；不可靠的物種必須使用較廣類群或「疑似」並降低信心，不得由檔名或主題捏造。
- 任何正片、片頭、單段或 Shorts 轉檔開始前，App 必須成功啟用 Windows 防睡眠保護；轉檔完成、失敗或取消且不完整檔清理完成後才解除。轉檔期間 App 關閉按鈕停用，Windows 關機／登出要求也會由視窗阻擋；強制關機或斷電仍非軟體可保證防止。

## v0.51.0 本輪完成

- 修正照片／指定影格分析遇到既有字幕時間重疊時，AI 建議文字被直接捨棄的問題。新版會完整顯示簡化後字幕、影像證據與目前重疊字幕的文字／時間；使用者可先在分析視窗修改，或按「加入字幕頁調整重疊」。
- 重疊的新字幕以 `DRAFT` 加入，既有字幕不覆寫。字幕頁會把所有互相重疊的新舊項目同時顯示紅框；時間調整到不再重疊後即恢復原色，仍重疊的項目不可誤設為已確認。
- AI 知識型字幕新增 1–300 的「目標字幕數」欄位，預設 100。舊流程通常每個保留片段只取一段，所以素材約六十段時常得到 6x 筆；新版會依目標數在較長片段內增加分散取樣。實際數量仍受片長、既有字幕與可用空白時間影響，數量愈多會增加 AI 用量與等待時間。
- 正片、片頭、單段與 Shorts 在開始轉檔前會顯示預估檔案大小、所需時間、輸出磁碟目前剩餘及完成後預估剩餘。Main process 會在真正開始前再讀取磁碟；若預估完成後無法保留至少 1 GB，會提示先清理或更換磁碟並阻擋轉檔。
- Shorts 補齊 H.265 Intel QSV GPU 預設與同一套磁碟預檢，不再因未傳編碼選項而落回舊 CPU H.264。

## v0.50.0 本輪完成

- 新版轉檔預設使用 Intel Quick Sync Video（QSV）GPU 的 H.265／HEVC；另有 QSV H.264，以及 CPU H.265／H.264 備援選項。實際使用前仍會依本機 FFmpeg 與顯示卡驅動能力進行輸出驗證。
- 每張照片卡預設勾選「AI 分析照片」，可分析物種、物品、地點與可見事件；結果先以可修改字幕草稿顯示，按確認後才寫入正片或片頭字幕頁。
- 每支影片卡可輸入一個或多個來源影格時間（例如 `00:12, 01:05.500`），只抽取指定低解析影格分析，再讓使用者修改文字與時間。分析會遵守目前 IN／OUT 與片頭範圍，不修改來源影片。
- ChatGPT／OpenAI 為預設分析路徑，Codex／ChatGPT 登入為備援。Google Lens 提供人工輔助入口：使用者自行在 Lens 選取照片或影格，再將辨識結果貼回由 ChatGPT／Codex 簡化；App 不會自動上傳本機檔案到 Google Lens。
- 影像分析草稿預設為待確認，只有按「確認並加入字幕頁」才保存為已確認字幕；既有字幕不會被覆蓋，重疊與超出時間線會明確提示。

## v0.49.0 本輪完成

- 正片完成後的 YouTube 預設交接改為：打開 Chrome 的 YouTube Studio 上傳頁、在檔案總管選取最新 MP4 並複製完整路徑，再由使用者親自拖入頁面；既有官方 YouTube API 上傳保留為第二選項，兩種方式都不會自動公開。
- 正片、片頭與 Shorts 轉檔新增 H.265／HEVC 與 H.264／AVC 選擇；新專案與新偏好預設 H.265，H.264 作為舊裝置相容選項。輸出紀錄會保存實際 codec。
- 轉檔頁新增單次浮水印勾選，預設勾選；取消只影響本次新 MP4。浮水印設定頁改為可縮放、不橫向溢出的自適應欄位與可換行操作列，避免小視窗互相覆蓋。
- AI 發布素材以 Codex／ChatGPT 登入主生成，OpenAI API 為同一 ChatGPT／OpenAI 路線的備援；可另行設定 Gemini 2.5 Flash 作第二次復核，只能在 ChatGPT 已產生的標題與縮圖候選中建議選擇，不取代主結果。
- 標題與縮圖工作台把選定結果、標題候選與實際縮圖提前呈現；標題限制 100 字、候選須具體對應片頭畫面，縮圖短文案與標題互補。說明、章節與外部貼回移到後段，減少首屏干擾。
- AI 字幕故事板分析新增動物物種與物種說明欄位；只能依可見畫面判斷，不確定時使用較寬分類及「疑似」，同時降低信心並保留提醒，避免把不確定物種寫成事實。

## v0.48.0 本輪完成

- 新增獨立「浮水印」功能頁；設定保存於目前專案，預設沿用草漯沙丘地質公園已驗證版式：中文「漫步／風光」左下兩行、英文「SceneryWalker」右下。
- 浮水印可設定首次顯示、每次開始間隔、每次顯示時間、淡入／淡出、文字與底框透明度、安全邊距、中文／英文位置與排列；正片完成輸出、獨立片頭及 Shorts 可各自啟用。預設每 360 秒顯示 15 秒，淡入／淡出各 1 秒。
- 正片與片頭輸出會從唯讀來源建立新 MP4，並在字幕之後套用週期浮水印；不修改來源或舊成品。Manifest 升級為 schema 16，舊專案自動補入預設設定。
- AI 發布素材改為優先擷取已選片頭片段的實際時間點，再由正片時間線補足三張候選影格；主題、故事摘要、片頭順序與畫面一併交給可用的 AI provider。
- AI 產生完成後會自動捲到明確的結果摘要，直接顯示 3–5 個標題、目前選定標題與三張已本機合成的 1280×720 縮圖，不再因內容區裁切而看不到結果。
- 已永久嵌入 MP4 畫面的字幕屬影像像素，不能直接換掉舊字；只改字幕時仍須使用無字幕乾淨影片或原始來源產生新版本。SRT／可切換字幕軌才可不重編影像直接替換。

## v0.47.0 本輪完成

- 字幕頁底部的「片頭頁／字幕頁共用預覽」改為可收折，進入字幕頁時預設收起，避免占用上方影片與字幕預覽空間。
- 點「展開」才載入最近的共用片頭預覽紀錄；可隨時再按「收起」，播放、開啟位置與複製路徑功能維持不變。
- 片頭頁仍維持原本直接顯示方式，不改變既有剪輯流程。

## v0.46.0 本輪完成

- AI 字幕產出後預設全部為「已確認」，不再要求逐筆先確認；使用者仍可修改時間與文字。
- 字幕清單新增「全部確認／全部取消確認」切換，以及選取字幕的「確認選取／取消確認／刪除選取」批量操作。
- 字幕清單每筆旁新增獨立刪除按鈕；可用 Shift 連續多選後批量取消確認或刪除，刪除前會顯示安全確認。
- 所有刪除只移除專案字幕清單，不會刪除影片、照片、來源檔或代理快取。

## v0.45.0 本輪完成

- YouTube 上傳會把已保存的中文說明、English summary、章節時間與 hashtags 組成實際送出的說明；接近 5,000 字時優先保留章節與 hashtags。
- 上傳改為兩階段：先編輯，再進入集中確認頁。確認頁可播放實際 MP4、查看最終縮圖、完整標題／說明、頻道、章節、兒童內容與可見度；勾選人工檢查後才可送出。
- 預覽檔案庫啟動 YouTube 上傳時也會讀取目前專案保存的 AI 發布素材，不再只從剛完成的輸出帶入。
- 新增受成品索引與專案 manifest 限制的唯讀串流預覽；Renderer 仍不能指定任意本機影片或縮圖路徑。
- 真實頻道發布仍須由使用者在最後確認頁明確執行；自動測試不發布任何影片。

## v0.44.0 本輪完成

- AI 發布素材現在會依序嘗試真正的 OpenAI Responses strict JSON schema、Codex／ChatGPT 登入 provider，兩者失敗才使用離線 fallback。
- OpenAI 只送出主題、canonical timeline 摘要與三張低解析快取候選影格；請求使用 `store:false`。Codex 使用 ephemeral、read-only sandbox。
- 外部 AI 貼回升級為完整 publish schema，會驗證標題、縮圖候選 ID、章節時間與 user-edited 保護。
- AI 圖片生成仍未啟用；縮圖僅可用來源影格本機合成或 JPG／PNG 匯入。

## v0.43.0 本輪完成

- 新增第七頁「AI 發布素材」：主題編輯、標題候選、說明、hashtags、章節、外部 AI 提示詞貼回與追溯縮圖候選。
- 片頭頁加入 Intro 片段選擇／排序的 Shorts 產出（1080×1920，60 秒預設或明確選擇 180 秒）。
- YouTube 上傳可在人工確認後帶入縮圖；影片成功、縮圖失敗會分開顯示並可重試。
- v0.42 的 AI 後端仍屬 partial：目前遠端帳號只做診斷，本版候選仍標示為本機 fallback，不冒充已完成 Structured Outputs。

## v0.42.0 本輪完成

- 修正「將字幕永久嵌入這次 MP4」勾選項：輸出開始前可取消，且即使字幕尚未確認或需要複核，也不會把已勾選狀態鎖死。
- 啟用字幕嵌入仍需已確認且與目前時間線同步的字幕；取消只影響本次輸出，不修改來源檔。

## v0.41.0 本輪完成

- Concat、Intro、字幕與全域成品庫共用 `useOutputLibrary`、`OutputRecordActions` 與 purpose filter；播放、開啟位置、複製路徑的錯誤處理集中管理。
- 全域成品庫仍保留既有 MP4 登記、歷史索引移除與 YouTube／BiliBili／TikTok 交接；這些發布操作不會被共用元件取代或隱藏。

## v0.40.0 本輪完成

- 主畫面新增六步主要工作區導覽：素材與順序、片頭、配樂、字幕、預覽輸出／成品庫、發布；設定仍集中在上方入口。
- 新增素材編輯工作區入口，將 IN／OUT、排除／局部放大、音量與安插集中於同一個分頁入口，沿用既有安全子編輯器。
- Intro／字幕共用預覽清單改用 `OutputLibrary`，播放、開啟位置、複製路徑走同一套 compact actions。
- 字幕與配樂有未保存修改時，關閉會提供「保存並離開／放棄並離開／返回編輯」三選一；字幕文案改為 AI 新 cue 預設已確認。

## v0.39.0 本輪完成

- 字幕預覽與 MP4 burn-in 共用 `SubtitleStyleProfile`（位置、字級、顏色、陰影與外框），輸出會依 360p／480p／720p／4K 等比換算。
- 時間欄位新增可重用的分:秒.毫秒輸入元件；字幕與配樂 timeline/source/fade 使用整數毫秒保存，Enter 會前進下一欄。
- 主畫面顯示保存中／已保存時間／保存失敗狀態；字幕與配樂工作區收到背景 project snapshot 時，未保存草稿不會被靜默覆蓋。
- 時間線驗證、字幕複核、配樂匯入與輸出檢查都引用共享 `TimelinePlan`；舊 schema 與 80% 等有效音量值保持相容，新專案與新素材預設 100%，可調上限 300%。

## v0.38.0 本輪完成

- 建立 `CURRENT_PRODUCT_SPEC.md` 作為目前產品與資料模型基準；新增 ADR 0035 記錄整合決策。
- Project manifest 進入 schema 14，Main／Intro timeline 與字幕複核 revision 分開追蹤；背景工作帶有專案 ID，執行中禁止切換專案以避免寫錯專案。
- 新增共享 `TimelinePlan`，讓輸出位置、交接重疊、字幕與配樂使用同一套時間線計算。
- AI 字幕重跑可選「填補空白／保留人工修改／替換所選範圍 AI」；人工、匯入及 userEdited 字幕受保護。
- 「將字幕永久嵌入這次 MP4」在開始輸出前永遠可以取消；重新啟用仍會檢查已確認且最新的正片字幕。

## v0.37.0 本輪完成

- AI 字幕分析完成後，新產生的字幕 cue 預設標記為「已確認」，可直接進入預覽與匯出；仍可在字幕頁逐筆改回待確認或排除。
- 字幕清單支援單選與 Shift 起點／終點連續選取；批次「取消確認」只改狀態、不刪除內容，批次刪除會先顯示確認並只移除專案字幕。
- 字幕文字、開始／結束時間、確認狀態仍透過保存字幕寫入 manifest；重開後可恢復，SRT 匯出沿用既有驗證與 timeline revision gate。

## v0.36.1 本輪完成

- 修正「將字幕永久嵌入這次 MP4」勾選狀態：即使上次偏好為開啟、但目前沒有已確認字幕或字幕需要複核，仍可直接取消，不會被鎖死。
- 未開始輸出前可取消字幕嵌入；未勾選時仍會阻止不符合條件的重新啟用，避免產出不完整字幕。
- 更新輸出頁提示文字，清楚區分「本次輸出」與來源檔保護。

## v0.36.0 本輪完成

- AI 配樂搜尋、AI 片頭分析、AI 知識型字幕、字幕 480P 預覽與片頭／正片串連預覽改由主程式背景工作持續執行；關閉功能視窗不會中斷工作。
- 主畫面新增背景工作狀態列，會顯示執行中、完成、失敗或取消；重新開啟功能頁時，已保存的配樂結果、字幕草稿與預覽檔案可繼續查看。
- AI 片頭分析結果會保存至目前專案；重新開啟片頭頁可選擇「套用最近分析結果」，不會在背景完成時靜默覆蓋原本手動片頭順序。
- 使用者按功能內的「取消」仍會取消該工作；關閉視窗本身不再視為取消。

完整階段變更索引：[`docs/CHANGELOG.md`](docs/CHANGELOG.md)；每次可交付功能也會同步記錄於 [`docs/VERIFICATION.md`](docs/VERIFICATION.md)。

## v0.35.0 本輪完成

- 配樂頁新增「只搜尋有 royalty-free／授權線索的音樂」勾選。啟用後，AI 會把搜尋範圍與提示詞限定在 YouTube Audio Library、Creative Commons、明示可用條款或其他可核對的授權線索，並在每筆結果顯示授權線索。
- 此選項會保存為上次偏好，重新開啟 App、專案或配樂視窗後仍維持；搜尋結果也會保存目前是否啟用此條件。
- 「有授權線索」不等於法律上的無版權保證；仍需逐首打開原始條款，確認同步、商用、地域與署名要求後，才可指定本機授權 MP3 進入輸出。

## v0.34.0 本輪完成

- 修正 AI 配樂建議關閉配樂視窗後消失的問題。
- 最近一次搜尋結果會保存到目前專案 manifest；重新開啟配樂頁、重開 App 或重新開啟同一個專案，都會恢復曲名、作者、搭配理由、試聽連結、來源連結、趨勢證據與授權提醒。
- 新的搜尋完成後會立即寫入專案，只有完整結果才保存；取消或失敗不會覆蓋上一份可用結果。
- 結果仍只是試聽／選曲參考，未變成正式配樂來源，也不會下載或修改任何音樂檔。

## v0.33.0 本輪完成

- 配樂頁新增「依影片主題找配樂」：讀取目前專案已保存的主題、地點、故事摘要與觀眾承諾，按下後才啟動 AI，不掃描或上傳整支來源媒體。
- 使用 OpenAI Responses API 的即時 Web Search 產生多個可點開的 YouTube 試聽建議；目前 API Key 無額度、不可用或未設定時，會改用這台電腦既有的 Codex／ChatGPT 登入作為搜尋備援。
- 新增「AI 同時搜尋 TikTok／抖音近期熱門音樂」勾選，偏好會保存並於重開後恢復；勾選後要求以 TikTok Creative Center 等可核對來源附上觀察日期與趨勢證據。查不到新鮮證據時明確警告，不以舊榜單冒充近期熱門。
- 每筆結果顯示平台、曲名／作者、搭配理由、趨勢證據，並提供「開啟試聽」「查看來源」；YouTube 建議可一鍵加入既有參考清單，再指定自有或已授權 MP3。
- Main process 只允許 HTTPS 的 YouTube watch／YouTube Music／youtu.be，以及 TikTok 官方音樂／Creative Center 網址；阻擋 `file:`、任意網站、帳密式 URL 與把媒體路徑當命令執行。
- AI 建議不等於音樂授權。本版不下載音樂、不操控第三方轉檔站，也不自動混入建議曲；正式輸出仍須逐首確認權利並連結本機授權 MP3。

## v0.32.0 本輪完成

- 正片開始提示頁的背景可選第一個正片片段，或目前已確認的任一片頭精選片段；選單清楚顯示片頭順位、檔名及來源 IN／OUT。
- Main process 不信任 Renderer 提交的路徑，只接受目前專案仍存在的 Intro segment ID；輸出時重新讀取該片段的唯讀原始照片／影片，不使用 proxy 當背景來源。
- 背景畫面會依本次 360p／480p／720p／4K 成品規格等比處理；所選影片短於 3–7 秒提示頁時，只在明示的提示頁內延展末格。
- 片頭清單的標題列新增滑鼠拖曳排序；拖入新順位時數字即時變動，放開後保存 `introSegments`，同步更新 Timeline revision 與字幕複核狀態。原本往前／往後按鈕仍保留。
- 提示頁背景選擇保存為上次偏好；若該片頭段已移除或不在目前專案，UI 安全退回正片開場，Main process 也會阻擋過期要求。

## v0.31.0 本輪完成

- 正片輸出勾選「自動串接已確認片頭＋正片」時，會強制開啟正片開始提示頁設定；取消設定即取消串接，未確認時按「開始產出」也會被安全阻擋。
- 提示頁可選 3–7 秒、輸入兩行文字，分別調整兩行字級、間距與 30%–85% 半透明暗色遮罩；上次設定會持久保存。
- 參考草漯沙丘前案，以正片第一個唯讀來源片段的開場畫面為背景，預設 3 秒、兩行白字、62% 暗色遮罩與 0.3 秒柔和疊化；另可選淡至黑或直接切換。
- 實際 FFmpeg 輸出會把提示頁插在最後一段片頭與第一段正片之間，聲音使用靜音底並維持既有 BGM／limiter；內嵌字幕的正片時間會同步後移，不會在提示頁上誤顯示正片字幕。
- 文字以獨立短暫 UTF-8 text file 傳給 FFmpeg，避免中文、空格或長字串造成 Windows 命令列問題；完成、失敗或取消都會清除暫存文字與 filter script。

## v0.30.0 本輪完成

- 修正自動串接 Intro＋正片或永久嵌入字幕時可能出現的 `spawn ENAMETOOLONG`：FFmpeg 長濾鏡不再塞入 Windows 命令列，改由 App 建立唯一暫存 filter script；完成、失敗或取消都會清除。
- 產出頁開啟時會依上一次指定的輸出資料夾，自動產生本次 MP4 路徑及檔名，不必每次再開另存視窗。撞名時自動使用 `_02` 等新名稱，不覆寫舊預覽；仍可點輸出位置另行指定。
- 正片與 Intro 產出新增「將 MP3 配樂嵌入這次產出的 MP4」勾選。正片預設勾選，取消後本次只保留素材原音；兩種輸出各自記住上一次選擇。
- Main process 開始前仍驗證一次性輸出授權、檔名占用、來源與配樂存在性；配樂勾選時沿用既有 Timeline、source IN／OUT、淡入淡出、音量及 limiter。

## v0.29.0 本輪完成

- 片頭設定頁新增「看片頭時套用配樂」。勾選後會建立可播放的 480P 共用檢看 MP4，實際套用配樂頁的 Timeline、source IN／OUT、淡入淡出、各曲音量、素材原音百分比與 0.95 peak limiter；完成後自動開始播放。
- 片頭輸出頁也可勾選／取消配樂；上次選擇會保存並在下次開啟時沿用。無配樂與有配樂預覽使用不同 cache key，BGM 檔案或設定變更後不會誤用舊聲音。
- 字幕建立的 480P 片頭預覽會自動加入共用預覽歷史。片頭頁、字幕頁與片頭輸出頁都能重新播放、開啟檔案位置或複製完整路徑。
- 字幕內容維持可直接修改；「刪除這筆」與鍵盤 Delete 會先確認，再立即保存刪除結果。焦點位於文字或數字輸入格時，Delete 只編輯文字，不會誤刪整筆字幕。
- 配樂頁的本機 MP3 新增播放、開啟位置與複製路徑。所有操作只接受專案 manifest 內既有曲目 ID，Main process 重新驗證檔案，來源仍不改寫。
- 不操控第三方 YouTube 轉檔站、不自動關閉廣告或擷取音訊；保留 YouTube 參考連結＋指定自有／已授權 MP3 流程，並新增官方 YouTube Audio Library 入口。

## v0.28.0 本輪完成

- 修正「片頭 480P 已完成，但按 AI 知識型字幕沒有產出」：App 現在會先做極小的故事模型實際請求，API 不可用時不再先耗時解碼大型 MOV／HEVC。
- 已確認目前 OpenAI API Key 的 project 回覆 `credit_balance_exhausted`；這是 API 帳務／額度，和 Codex／ChatGPT 顯示的使用量不同。
- 知識型字幕新增真正的 Codex／ChatGPT 登入備援：這台電腦已登入 Codex 時，OpenAI API 缺少額度或 Key 後會自動切換，不需要複製或讀取登入 token。
- Codex 備援只接收 App cache 內的低解析三格故事板與專案故事背景，採唯讀沙箱、暫存工作及結構化 JSON；不傳送整支原始影片、不修改來源，結果仍是逐項人工確認的草稿。
- 多個字幕候選會分批送入同一次 Codex 工作，避免每段各啟動一次造成長時間等待；結果與來源 fingerprint、時間、故事背景、模型及分析器版本綁定快取。
- 「同時分析素材語音」仍預設關閉；Codex 備援不接收音訊，若勾選語音分析仍需可用的 OpenAI API。字幕翻譯與 AI 片頭的 Codex 備援不在這個小改版內。

## v0.27.0 本輪完成

- 片頭影片的 IN／OUT 拉桿改為「檢看範圍」：可在來源有效時間內自由拉長，不再被目前每段最高秒數截住。
- 超過每段輸出上限的片段會以橘紅色卡片、拉桿與說明即時警示；拖回上限內便恢復正常，完整檢看範圍仍可依整體／單段模式循環播放。
- 產出前會顯示二次確認，安全預設為返回調整；確認後保留每段所選 IN 起點，只轉出目前每段上限的長度。例如選取 18 秒、上限 12 秒時，實際由 IN 起轉出 12 秒。
- 相同截取規則套用於 Intro 預覽、片頭自動串接正片及 480P 字幕片頭預覽；Project manifest 繼續保留完整檢看範圍，不破壞來源或既有專案。

## v0.26.0 本輪完成

- 網格「時間／大小、規格／編碼」仍維持兩行，但重新分配左右欄寬；「編碼」標籤固定橫排，不再因 codec 文字較長而被擠成上下兩字。
- MOV 代理流程升級為 `preview-v3`。iPhone HEVC MOV 優先採用實測較快且穩定的軟體解碼路徑，其他素材仍保留硬體→軟體→無聲代理 fallback。
- MP4 代理固定輸出 H.264 `avc1`、AAC、CFR、`faststart`，並修正 Apple MOV 常見的音訊時間戳；每個新代理及 cache hit 都會以 ffprobe 驗證 codec、尺寸與可播放時長。
- 過短或毀損的舊 MP4 不再被視為有效 cache；`preview-v3` 會在該素材下次要求預覽時局部重建，不掃描整批來源。
- 以專案中的 iPhone 4K60、10-bit HEVC/HLG、Dolby Vision、旋轉 MOV 實測完整轉成 270×480 H.264/AAC MP4，36.29 秒代理可讀，來源 SHA-256 前後相同。

## v0.25.0 本輪完成

- 字幕工作台新增「片頭／正片」複選範圍，可只分析其中一段或同時分析兩者；兩個範圍使用獨立時間基準，舊字幕自動視為正片字幕。
- AI 僅讀取勾選範圍，片頭中的照片也可建立畫面／地點／故事知識型草稿；未勾選範圍的既有草稿與已確認字幕不會被清掉。
- 選擇片頭後，AI 草稿完成會自動建立 App cache 內的 480P MP4 代理，頁面顯示實際進度並可取消；有效快取直接重用，離線 BGM 不會阻擋字幕畫面檢視。
- 480P 片頭代理可播放與拖曳，字幕依播放時間動態切換；逐筆文字修改會立即反映在畫面上。
- 字幕顯示可調高低位置、文字大小、顏色、陰影及外框寬度，並保存為下次開啟預設。代理只供檢視，不取代正式輸出來源。

## v0.24.0 本輪完成

- 網格卡的片段、音量、安插只要已有保存設定，就改成高對比狀態色並顯示「已設」；三種設定分別使用琥珀、青色、綠色，未設定按鈕維持低調色。
- 片段狀態包含 IN／OUT、正片排除或局部放大；音量與安插依各自已保存筆數判斷。顏色之外亦更新文字、提示與無障礙名稱。
- 移除 Intro 3 分鐘硬上限。網格加入片頭仍會把目前目標時間增加新片段秒數；超過 3 分鐘後只顯示紅色警示，不阻擋保存、預覽或輸出。
- Intro 仍保留最多 50 段及每段 3–22 秒限制；「目前目標時間」至少需 3 秒，但可設定為 4:00 或更長。

## v0.23.0 本輪完成

- 從網格的片段時段加入片頭時，App 會先把目前片頭時間上限增加該片段秒數，再保存片頭清單；原本設定較短時不會因此加不進去。既有 3 分鐘專案安全上限仍保留，達上限時會明確提示。
- 加入成功視窗同時顯示片頭中的實際順位與更新後時間上限，仍可直接跳到片頭頁確認。
- 網格檔案資訊壓縮成標題列及兩行「時間／大小、規格／編碼」，保留較清楚的字級並減少空白高度。
- 檔名會和前後片段比較：英文前綴及年份／日期一致時，省略空間優先留給尾端時間與流水號；任一相鄰檔案的前綴、年份或日期不同時，改為優先顯示檔名前端。完整檔名仍保留於滑鼠提示及無障礙名稱。

## v0.22.0 本輪完成

- 網格卡片移除重複的完整路徑與逐卡唯讀說明，並壓縮資訊間距；來源唯讀狀態仍固定顯示在程式上方，清單檢視則保留完整路徑。
- 「Aa 設定」新增整體介面縮放並跨重開保存；支援設定按鈕、`Ctrl`＋滑鼠滾輪、`Ctrl`＋上下鍵、`Ctrl`＋加減號及 `Ctrl+0`。
- 片段、排除、音量與安插時間改為分開的分鐘／秒數欄位；起點分鐘按 Enter 依序跳到起點秒數、終點分鐘，減少長時間素材的輸入負擔。
- 「固定時間段／片頭素材」併入「片段時段／局部放大／畫質優化」，新時段預設放大 0%（不改構圖）並勾選加入片頭；保存後顯示實際順位，可直接跳到片頭頁確認。4K MP4 選項保留在同一區。
- 片頭上限提高為 50 段。片頭播放器預設「整體循環」，依目前順位從第 1 段接續到最後一段，再回第 1 段；也可切換「單段循環」，暫停後不會自動跳段。

## v0.21.0 本輪完成

- 網格素材卡的工具列改為扁平單列：「片段／音量／安插」使用短標籤，上移／下移只保留圖示；完整說明保留在提示與無障礙名稱，避免按鈕被擠成直排長條。
- 局部放大新增「平衡優化（建議）／細節優先／消噪優先／關閉」四組固定預設。預設採輕度消噪＋適度銳利化，FFmpeg 只在指定來源時段套用；升頻不會假稱能恢復來源遺失的原始細節。
- 保存局部放大時可勾選直接加入片頭、指定目前第幾順位，也可同時開啟該時段的 4K MP4 輸出確認頁；仍須在輸出頁按 OK 才實際轉檔。
- AI 片頭選定素材改為優先串流唯讀原始影片，從片段 IN 自動播放，到 OUT 立即回到 IN 不間斷循環。原始 codec 若無法由 Electron 解碼，會清楚顯示並由使用者改用快速短代理，不再默默長時間轉圈。
- 關閉 Windows 視窗時新增帶提示音的可愛二次確認；安全預設焦點是「繼續剪輯」，確認後才真正關閉。自動測試／封裝 smoke 不會被對話框阻擋。
- Manifest 升級為 schema 13；schema 1–12 會補上建議的局部放大畫質預設，其餘專案資料保持相容。

## v0.20.0 本輪完成

- 「刪除／排除部分片段」與 AI 片頭預覽改用獨立來源比例框，16:9、9:16 與其他比例均以 `contain` 完整顯示；播放列、時間軸與設定欄在畫面外，不再遮住影像。
- 每支影片可設定多個非破壞性局部放大區段：來源開始／結束時間、100%–400% 倍數與 X／Y 中心點。設定保存至專案，並套用於正片、片頭及固定時間段輸出。
- 排除編輯器可把固定來源時間段加入目前片頭，或從唯讀原始來源輸出實際 3840×2160 MP4；低於 4K 的來源只能等比放大，不會捏造原始細節。
- 片頭內建預覽改為只建立目前選取的 3–22 秒快速區段代理，而不是先轉完整大型 4K／HEVC 影片；cache 綁定來源 fingerprint、IN／OUT 與 `clip-preview-v1` 版本，支援硬體解碼嘗試、軟體及無聲代理 fallback。
- Manifest 升級為 schema 12；schema 1–11 專案自動補上局部放大資料，不遺失既有來源、順序、排除、音量、片頭、BGM 或字幕。

## v0.19.0 本輪完成

- 片頭新增「每段最高秒數」統一設定，範圍 3–22 秒、預設 15 秒；套用時會在來源可用長度內盡量平均分配各段。設定會自動保存到專案，改成 12 秒後重開同一專案仍以 12 秒為目前預設。
- AI 片頭分析可另外輸入人物／事件／故事導向文字，並指定一支影片作為優先分析基底；總片頭時間與每段上限可先設定再重跑。4K 預覽會實際輸出 3840×2160，但低於 4K 的來源只會等比放大，不會憑空增加細節。
- 字幕工作台可由原生選檔視窗匯入 UTF-8 `.srt`（含 BOM、逗號或小數點毫秒與多行文字），匯入後仍可逐項修改開始、結束與文字。來源 SRT 維持唯讀。
- 正片與片頭產出頁底部會分別列出曾經產出的檔案；點選檔名即可依 `.mp4` 播放器設定開啟，重開 App 後仍可查找。
- 影片代理升級為 `preview-v2`：依 ffprobe 的實際顯示尺寸與旋轉資訊建立等比例 480p／30fps proxy，舊資料缺少顯示資訊時會局部重新探測。音訊 codec 不相容時會安全重試無聲 proxy，失敗時可重建或改用外部播放器查看唯讀原檔。
- 已實測使用者回報的片頭第三段來源：原始 4K/60 HEVC 可正常解碼並產生 H.264/AAC 代理；先前不能預覽是因舊代理工作中斷，只留下未完成 `.partial.mp4`，不是來源影片損壞。

## v0.18.0 本輪完成

- AI 字幕改為「畫面＋主題／地點知識」優先：預設不轉錄素材原音，會依畫面與故事背景建立地方特色、歷史文化、自然生態、森林養護或環境知識草稿；語音轉錄改為預設關閉的獨立勾選項。
- 片頭頁先設定 0:03–3:00 的最長時間，再開始或重新分析；不再開頁即自動執行。OpenAI 人物／事件／故事比對與本機畫面統計備援以不同狀態顯示。
- 片頭片段可往前／往後、調整影片 IN／OUT 與 3–22 秒長度；照片為 3–7 秒。可加入專案既有素材，或從其他資料夾唯讀加入影片／照片。
- 新增五種固定色溫／增豔預設：自然原色、暖陽金色、清透冷色、旅遊增豔、暖色增豔；可選擇沿用到正片，實際 FFmpeg 輸出與片頭畫面預覽使用同一組預設。
- 網格、安插、放大、總體、片頭與字幕預覽統一採等比例完整顯示；播放器操作列位於畫面外，不再遮住 16:9、9:16 或其他比例的影像。
- Manifest 升級為 schema 10；舊專案自動補上 1:30 片頭目標與自然原色色彩設定，不遺失既有編輯資料。

## v0.17.0 本輪完成

- 「產出串連預覽」可將已確認的繁體中文字幕真正嵌入 MP4，並可選英文、簡體中文、日文或韓文，最多同時兩種。
- 每種字幕可獨立設定上／中／下位置與文字大小；長句會依輸出寬度自動換行，同位置雙語會自動分層。
- 翻譯先使用目前 OpenAI API 帳號的全新無狀態 Responses 請求；失敗時才使用另行加密保存的 Google Cloud Translation API Key。
- 網格影片中央縮圖保留左鍵直接播放，右鍵顯示 proxy／原檔選擇；底部重複外部播放按鈕移除。
- 每支影片卡重新提供清楚的「刪除／排除部分片段」入口，來源檔、proxy 與 metadata 都不會刪除。

## 目前功能

- 選擇單一或多個影片／照片，或選擇來源資料夾；白名單包含 JPG／JPEG／PNG／HEIC／HEIF 與 MOV 等常見格式，副檔名不分大小寫。
- 依智慧順序、自然檔名、拍攝／檔案時間或加入順序排列。
- 顯示縮圖、類型、大小、時間、影片時長與基本規格；網格隱藏重複來源路徑，切換清單檢視仍可查看完整路徑。
- 圖片放大；影片以低解析代理播放、暫停及拖曳。放大影片依 ffprobe display dimensions／rotation 維持 16:9、9:16 等原始顯示比例，控制列位於畫面外，不遮住影像。
- 網格內可直接播放／暫停每支影片的代理預覽，不必先打開大視窗。
- 網格影片縮圖上原本的「點擊放大」區域，左鍵會直接依副檔名播放器設定開啟唯讀意圖原檔，不再先開 App 放大視窗；照片縮圖仍在 App 內等比例放大，網格播放及其他控制不變。
- 每支影片預覽下方有同一條雙把手 IN／OUT bar；設定保存於 App manifest，不寫入來源 metadata。
- 依目前排序連續播放全部素材，不產生檔案。
- 照片加入時預設顯示 5 秒，每張可在網格調整為 3、4、5、6 或 7 秒；設定會保存並用於總體預覽、時間線及串連 MP4。
- 每張照片預設啟用草漯沙丘前案已採用的 Camera Shutter Click（輸出增益 70%），可在照片卡片逐張關閉；總體預覽與實際串連 MP4 都會依設定播放。
- 每張影片卡可把已排入正片的照片或其他影片安插在指定來源時間；App 只在 manifest 記錄安插點，輸出時非破壞性展開為主影片前段／安插素材／主影片後段，素材不會在正片重複播放。
- 安插視窗可依來源資料夾篩選素材，也可直接開啟 Windows 資料夾選擇器加入另一個資料夾；新加入素材會先留在「待決定」，確認安插前不會自動混入正片。
- 插入影片有獨立雙把手 IN／OUT，可縮短或重新放寬到來源有效範圍；同一安插時間可接續多張照片／影片，並以「接前／接後」調整播放次序。
- 素材安插點必須在主影片目前保留範圍內，並距保留段兩端至少 0.75 秒；取消安插後，素材會回到安插前的正片順位。
- 安插、排除、片段與音量區段的開始／結束使用獨立「分」「秒」輸入格；按 Enter 會由起點分鐘依序前進，manifest 內仍保存整數毫秒，維持輸出精度。
- 照片點擊放大後依 display dimensions／rotation 維持 16:9、9:16 等原始比例，以 `contain` 完整顯示，不裁切或拉伸。
- 依目前排序串連所有影片與照片；每個交接可選 0.3／0.5／0.7 秒影像疊化與音訊淡化，直式照片沿用中央等比＋同源模糊背景。
- 串連預覽可選 360p、480p、720p、1080p（1920×1080）、1440p／2K（2560×1440）或 4K；新安裝預設 1080p。Shorts 可選 1080×1920 或 1440×2560，皆依同一 Canvas 規格等比構圖。
- 「AI 精彩片頭建議」先以本機亮度、色彩與幀間變化建立少量來源可追溯候選；設定具可用額度的 OpenAI API 後，再以短音訊與低解析三格故事板優先比對人物、事件、故事脈絡與地點，最後才參考本機動態／色彩分數重新排序。
- 沒有完整故事背景或 API 憑證時，片頭會明確顯示原因並退回本機候選；AI 不以臉孔外觀猜測真實身分，也不把不確定地點當成事實。
- 每個片頭建議均可依素材經 rotation 修正後的原始顯示比例完整預覽，不裁切或拉伸；並可調整 IN／OUT、上移、下移或排除，再輸出 360p／480p／720p／4K Intro 預覽。App 不再限制片頭總長為 3 分鐘；超過時只顯示紅色警示。最多 50 段、每段至少 3 秒且最多 22 秒，AI 建議、人工修改與輸出共用同一驗證規則。
- 片頭預覽可選「整體循環」或「單段循環」；預設整體循環會按目前順位逐段播放，最後一段結束後再回第一段，按暫停即停止推進。
- 片頭片段標題列可直接用滑鼠拖曳重排，順位會即時變動並在放開後保存；往前／往後按鈕仍可使用。
- 產出頁會自動沿用上次輸出資料夾並準備不覆寫的 MP4 檔名；需要變更時仍可用 Windows 原生儲存視窗另行指定。按「OK，開始產出」才執行，可查看進度與取消。取消時會先要求 FFmpeg 安全寫完 MPEG-4 結尾，若已產生足夠畫面便保留較短、可播放的 MP4；若取消得太早而無法形成有效媒體，才清理 App 自己的 partial 並明確提示。
- 正片輸出頁預設勾選「自動串接已確認片頭＋正片」；片頭依目前確認順序放在正片之前，也可取消勾選而只產出正片。Main process 會再次核對片頭與正片片段，不能用過期的畫面清單輸出。
- 正片成功產出後預設倒數 60 秒開啟 YouTube 最後確認頁；使用者可在輸出前取消勾選，或在倒數中按取消。取消只停止上傳準備，已完成的本機 MP4 仍完整保留；倒數不會跳過頻道、標題、兒童內容、隱私與人工確認。
- 程式上方「預覽檔案庫」會持久保存 App 產出的正片、片頭與取消後有效短片，重開 App 後仍可播放、在檔案總管找出或投稿。舊版本已產生但未被登記的 MP4，可用原生多選視窗加入索引；移除歷史紀錄不會刪除磁碟檔。
- 網格／清單檢視。
- App 會保存上次使用的網格／清單、輸出解析度、疊化秒數、正片與 Intro 的 MP3 嵌入選擇、Intro 串接、輸出後上傳準備、YouTube 不公開／私人選擇及各類素材／專案／成品／字幕／配樂／播放器／OAuth 選檔資料夾；重開後直接沿用。兒童內容屬每支影片的合規確認，不會被自動沿用。
- 程式上方「Aa 設定」可調整全介面文字及 75%–150% 整體縮放，特別涵蓋網格卡片下方資訊；設定即時套用並在下次開啟時恢復，也可用 `Ctrl`＋滑鼠滾輪或鍵盤快捷鍵縮放。
- 程式上方顯示目前版本，並提供畫面上的上一步／下一步按鈕以及 `Ctrl+Z`／`Ctrl+Y`（另支援 `Ctrl+Shift+Z`）；最多保留目前工作階段 50 個專案資料變更，來源檔永遠不列入復原操作。
- 每張素材卡可「從正片移除」；安全確認會列出影響，且預設焦點在取消。此動作只移除正片／待決定引用，絕不刪除磁碟來源、proxy 或 metadata。
- 最近移除區與操作後提示均可一鍵恢復；原順序、安插紀錄、音量與正片排除設定完整保留，重開 App 後仍可恢復。
- Intro 與 Main 引用獨立；每個 Intro segment 可單獨移除／恢復，同來源其他片段與正片不受影響，重新分析也不會自動復活手動排除片段。
- 自動保存最小 project/source manifest，重新開啟後恢復。
- 左上角「檔案」選單可儲存、另存命名 `.swproj` 專案或開啟舊專案；專案檔包含素材引用、順序、IN／OUT、照片時長、排除區段、Intro、音量、BGM、故事背景與字幕，但不複製媒體、cache 或 API Key。
- 衍生縮圖與預覽只放在 Electron 的 App Data cache。
- 「播放設定」提供全域預設及依副檔名覆寫；內建支援 Windows 系統預設、VLC、Windows Media Player、MPC-HC，也可瀏覽選擇其他 `.exe`。
- `.mp4`、`.mov` 已有獨立路由列，並可新增 `.mkv` 等其他支援副檔名；比對不分大小寫。
- 網格影片卡的「以外部播放器開啟」左鍵會立即依副檔名路由開啟唯讀意圖原檔；右鍵、鍵盤選單鍵或 `Shift+F10` 才開啟 proxy／原檔選擇視窗。第三方播放器的實際寫入行為不受 App 控制；放大預覽頁仍以明確選項視窗開啟。
- 指定播放器遺失或啟動失敗時會降級至 Windows 系統預設；再失敗則提示回到 App 內建 proxy，不會卡住 UI。
- 每張影片卡可建立多個不重疊的「音量區段」；範圍限制在目前 IN／OUT，音量固定 0%–300%。新專案素材原音預設為 100%，既有 manifest 的有效 80% 等數值會保留；未另外指定的區段使用專案預設。片段、音量或安插已有設定時，卡片按鈕會以不同高對比顏色顯示。
- 放大影片預覽提供可拖曳／點選的 10 ms 播放頭、毫秒時間顯示與穩定播放／暫停；可直接把目前播放位置設為正片排除區段的起點或終點。
- 每支影片可建立多個非破壞性「正片排除區段」；開始／結束限制於 IN／OUT，保存時自動排序並合併重疊或相鄰區段，也可單筆刪除或一鍵清除。
- 正片輸出會把 IN／OUT 扣除排除範圍後展開成連續保留子片段，不插入黑畫面或靜音占位；音量 automation、轉場、直式模糊、BGM 與字幕時間基準都使用實際保留片段。
- 全部有效範圍被排除的素材仍留在網格與來源 manifest，但不參與正片輸出；正片無保留片段時輸出按鈕安全停用。Intro 不受 Main 排除範圍影響。
- IN／OUT 縮短時，超出範圍的音量區段會安全裁切或移除，並在卡片顯示實際調整筆數。
- 補充匯入的素材逐一詢問放在最前、最後、指定素材前／後或待決定區；待決定素材不進入串連輸出。
- 網格卡片可用滑鼠左鍵長按後任意拖曳前後順序；拖動時 01、02…序號即時更新，放開後保存為 `timelineOrder`。上移／下移按鈕仍保留供鍵盤與精確操作，Main process 在輸出前再次核對。
- 9:16 素材會結合 ffprobe display rotation 判斷方向；16:9 輸出保持中央等比前景，左右使用同來源放大模糊填滿。
- 可加入一首或多首唯讀 MP3 配樂，設定 timeline、source IN／OUT、淡入淡出、順序及 0%–300% 音量；BGM 預設為 35%。多首曲目可依清單連續排列，並套用於正片與 Intro。
- 可混合加入多個 YouTube 連結作為來源／權利待確認參考，但 App 不會任意把 YouTube 影片轉下載成 MP3；每筆連結必須由使用者確認具使用權，再指定自有、已授權或透過 YouTube Audio Library 正式下載的本機 MP3 才能輸出。待確認或離線項目會安全阻擋輸出。
- 串連與 Intro 會混合片段原音和 BGM，最後套用 0.95 peak limiter；300% 是數位增益上限，不代表主觀響度三倍，也不保證無失真素材能被修復。
- AI 字幕預設直接用低解析故事板與專案主題／地點／故事背景建立知識型介紹，內容可涵蓋畫面直接相關的地方特色、歷史文化、自然生態、森林養護與環境保護；語音轉錄／說話者分段預設關閉，只有勾選「同時分析素材語音」才執行。
- 字幕頁採類 YouTube Studio 的逐項審核：同步 proxy 影像、時間、文字、說話者、畫面／事件／人物／地點證據、相關分數與警告均可核對；草稿可修改、確認或排除。
- 只有已確認 cue 能透過原生儲存視窗原子匯出 UTF-8 `.srt`；AI 草稿不會自動發布或輸出。
- 影片順序或 IN／OUT 改變後，字幕會標記需要複核；逐項確認並保存後，可在串連輸出永久嵌入一至兩種字幕。可選繁中、英文、簡中、日文、韓文，並分別設定位置、字級與自動換行。
- 「AI 帳號／故事」設定可保存多個 OpenAI API profile 並切換；API Key 由 Electron `safeStorage` 使用 Windows OS 加密並與專案分離。知識型字幕在 API 不可用時可透過本機 Codex 執行程式安全使用 ChatGPT 登入；App 不讀取或複製憑證。語音辨識與字幕翻譯仍不共用此備援。
- 故事背景的主題、人物、地點、故事／劇本／特色說明與觀眾承諾都有麥克風輸入；預設繁體中文、可切換英文。單次最多 120 秒／25 MB，辨識完成後不保存錄音檔；也可隨時用 Windows `Win+H` 輸入。
- OpenAI 429 錯誤會分開顯示 API project 額度／支出上限或暫時速率限制，並保留安全的錯誤代碼與 Request ID，不再把所有情況合併成同一句話。
- 非繁中字幕先以目前 OpenAI API profile 發出 `store: false` 的全新 Responses 請求；失敗時才用另行設定、Windows 加密保存的 Google Cloud Translation Basic v2 API Key。這不是 ChatGPT 網頁對話，也不能沿用 Codex 登入額度或 YouTube OAuth 憑證。
- 預設視覺模型為 `gpt-5.6-terra`，轉錄模型為 `gpt-4o-transcribe-diarize`；知識型字幕啟用 OpenAI API 與 Codex／ChatGPT 登入兩條實際路徑，其他 AI 仍只保留未啟用的擴充方向。
- schema 1–12 manifest 會自動遷移到 schema 13；舊照片安插資料會轉為通用素材安插，既有通用安插會補上來源位置，並保留照片時間、快門聲、字幕、音量、片頭與既有編輯欄位。未知或損壞 schema 會停止且不取代目前專案。
- 完成或取消後安全保留的 MP4 可直接依 `.mp4` 外部播放器設定播放。完成的正片串連預覽可透過使用者自己的 Google Desktop OAuth client 上傳至核對過的 YouTube 頻道，預設不公開、可改私人。
- 「平台上傳設定」會顯示 YouTube 的實際連結狀態、頻道名稱與頻道 ID。登入使用 Google 官方 OAuth 網頁；App 不提供帳號密碼欄位，也不讀取、顯示或保存 Google／YouTube 密碼，只保存 Windows 加密的授權 token。
- BiliBili／TikTok 採官方投稿頁安全交接：App 會複製完成檔路徑、在檔案總管選取 MP4 並開啟官方投稿頁；使用者仍需在平台內登入並確認標題、分區／隱私、版權及最後發布。未取得平台開發者應用與核准 scope 前，不假裝已完成自動 API 發布。

## 開發啟動

```powershell
npm install
npm run dev
```

## Windows 可攜版

已產生可直接啟動的 Windows x64 App：

```text
release\v0.75.0\SceneryWalkerSourceOrganizer-win32-x64\SceneryWalkerSourceOrganizer-v0.75.0.exe
```

重新封裝：

```powershell
npm run package:win
npm run smoke:packaged
```

此版本尚未簽章，也不是安裝程式；Windows 第一次開啟時可能顯示未知發行者提醒。

## 驗證

```powershell
npm run typecheck
npm test
npm run build
npm run smoke
npm run smoke:packaged
```

`npm run smoke` 會使用獨立暫存 `userData` 啟動隱藏的 Electron 視窗、確認完成載入後自動離開，不碰使用者目前專案。

## 資料位置與安全

專案 manifest、一般使用偏好、最近使用資料夾、preview cache、預覽成品索引、Intro／AI story analysis cache、AI provider 設定、YouTube 設定與外部播放器設定放在 Electron `userData` 目錄，而不是來源資料夾。麥克風短錄音直接在記憶體中送出辨識，不落盤為永久錄音。AI API Key、YouTube OAuth client secret 與 refresh token 另存為 OS 加密檔，不會進 `.swproj`、renderer、一般偏好、預覽成品索引或分析結果；平台帳號密碼始終只輸入官方登入頁。AI 呼叫只上傳本次候選的短音訊、低解析故事板與使用者填寫的故事背景，不上傳完整原始影片；`store:false`，但實際 API 資料治理仍依帳號與 OpenAI API 政策。使用者另存的 `.swproj` 也採同資料夾唯一 partial＋可恢復替換，只有原生儲存／開啟視窗選定的路徑可讀寫。Renderer 不取得 Node 或任意檔案系統權限；只能透過白名單 IPC 操作資產 ID 或持久化的預覽 job ID。MP3 路徑只能由原生選擇視窗加入，後續 IPC 不能改寫成任意路徑；YouTube 參考連結不會觸發任意下載。外部播放 IPC 也只接受資產 ID 與 `PROXY`／`ORIGINAL`；預覽檔案庫只登記 App 實際產出或使用者用原生視窗明確選取的 MP4，Main process 會在播放或投稿前重新驗證絕對路徑、存在性與檔案類型。從預覽庫移除只刪除索引項目，不會刪除 MP4。素材安插只保存 asset ID、時間、插入影片 IN／OUT 與原順位，不改寫來源。封裝時只有 SHA-256 符合既定值的沙丘快門聲會被複製到 App 自有資源，並附來源與授權紀錄。MP4、SRT 與 AI 設定同樣先寫唯一 partial；一般成功後才完成，使用者取消 MP4 時則以 FFmpeg 的安全結束與 ffprobe 驗證決定是否保留較短成品。Preview 永遠是衍生檔，不能作正式 Master 來源。

詳見 [Phase 0 架構與驗收](docs/PHASE_0_ARCHITECTURE.md) 與 [ADR-0024：網格設定狀態與無硬上限片頭](docs/adr/0024-saved-tool-states-and-unbounded-intro-duration.md)；先前決策保留於 `docs/adr/`。
