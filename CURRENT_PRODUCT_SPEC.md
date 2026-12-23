# Current Product Spec — v0.93.0

## 未發布：剪輯畫面

- 五個分頁：剪輯、配樂、字幕、片頭（含浮水印）、成品（含發布設定與 AI 發布素材）。下方較舊章節提到的 01–08 步驟對應到這些分頁，「總體預覽」由剪輯畫面的播放器取代。
- 換順序、剪頭尾、移動播放位置、加入檔案都能直接拖曳，並且都有按鈕或鍵盤替代方式。
- 同一來源檔可以有多個片段，各自保留剪輯；來源檔維持唯讀。
- 決策與預覽的限制見 `docs/adr/0073-film-preview-and-five-tabs.md`。
- 配樂不變速，時間軸長度永遠等於來源 IN／OUT 長度。編輯任一時間時由 `syncBgmTimes` 一起調整：改來源 IN／OUT 或時間軸開始，會移動時間軸結束；改時間軸結束，會改來源 OUT，最多到歌曲結尾。輸入到一半的時間先保留，保存時才檢查。
- 配樂頁仍只有一個整頁的「保存」。未保存的歌標示「此曲未保存」，保存失敗的原因顯示在該曲卡片上；同一時間只有一則錯誤。
- 網頁權限只允許主視窗使用麥克風（不含攝影機）與全螢幕，其他一律拒絕。

## v0.93.0 「正片即將開始」提示頁

- 輸出片頭＋正片時，提示頁插在最後一段片頭與第一段正片之間，長 3–7 秒。
- 文字最多四行，每行最多 80 字。第一、二行必填；第三、四行可留空，留空的行不佔位置，其餘各行仍垂直置中。
- 每行可設定大小（第一行 36–180、第二行 30–160、第三與四行 24–160，預設 64，以 1080p 為準）、中文字型與英文字型。行距是相鄰兩行中心的距離（50–240）。
- 中文字型：正黑體（粗，預設）、正黑體、標楷體、新細明體。英文字型：Segoe UI（預設）、Arial、Georgia、Times New Roman、Segoe Script，皆為粗體。英文字母（含越南文與帶重音的字母）、數字和空格用英文字型，其他字用中文字型。
- 太長的行自動縮小到畫面寬度的 90% 以內，並在設定視窗顯示「已自動縮小 A → B」。
- 電腦沒有所選字型時依固定順序替代（標楷體 → 正黑體粗；新細明體 → 宋體 → 正黑體粗；正黑體 → 微軟雅黑），並在設定視窗說明。
- 文字只有一個來源：1920×1080 畫布的 ASS 檔。輸出用 FFmpeg 的 ass 濾鏡燒入；設定視窗與影片預覽顯示同一個 FFmpeg 依同一份 ASS 文字產生的透明 PNG，不用 CSS 模擬。
- 預覽背景是所選片段入點的靜止畫面。輸出會播放原始片段、套用專案色彩，直式素材兩側補模糊背景。
- 新欄位（line3、line4、line3FontSize1080p、line4FontSize1080p、lineFonts）都是選填，存在使用者偏好，不需要遷移；舊偏好可直接開啟。
- 轉檔要求帶有提示頁文字的雜湊（startCardText）。文字、字型或替代字型改變時，不會沿用舊的畫面母檔。

## v0.93.0 素材聲音對位

- 片段原音一律以片段時間（IN 點為 0）對位：聲音晚開始、中途中斷或被 IN 點切到時補靜音，不把後面的聲音往前移。畫面影格同樣從 IN 點起算，畫面較晚開始時以第一格補滿。
- 一般輸出、分段、單次處理、CLIP、INTRO、SHORTS 使用同一規則；「保持原始多聲道」直接複製音軌時也保留原來的時間差。
- .mts、.m2ts、.ts、.mpg、.mpeg 只讀聲音時，FFmpeg 會從聲音開始處計時，因此必須一併使用畫面串流（只取一格、不寫檔），不可加 `-vn`。只取一格是為了避免 FFmpeg 預先讀入所有片段而占用大量記憶體。
- AI 字幕取音、無聲判斷、音訊試聽與 AI 降低人聲使用同一規則（`src/main/services/source-sound.ts`）。
- 基礎母帶、分段檔與單次處理的聲音檔，識別碼都包含 `SOUND_TIMING_VERSION`；改變聲音對位方式時必須提高版本。這些格式只讀畫面時，也必須同時讀取一點聲音（在濾鏡圖內，不可另開輸出，否則進度不會更新）；IN 點在 3 秒內的這類片段，單次處理畫面識別碼包含 `pictureTimingVersion`，其他畫面識別碼不變，已完成的畫面分段可繼續沿用。
- v0.79～v0.88 的 v2 分段檔無法確認聲音時間，不再沿用，改為重新轉檔；原檔不刪除。
- 配樂、拍照音效與插入素材音效的時間規則不變；預覽用的代理檔原本就正確，不需重建。

## v0.93.0 輸出的色階

- 每個片段進入串接前都轉成 limited range 並標示為 BT.709。照片與有標示色彩空間的影片會實際轉換；沒有標示的影片視為 BT.709，數值不變。分段之後直接接合、不重新編碼，任何一段不同都會讓顏色跳動或後面的片段顯示錯誤。
- 用 Intel 顯示晶片輸出時，影片以 Windows D3D11（`-hwaccel d3d11va`）解碼，不用 QSV 解碼器：FFmpeg 8.1.2 的 QSV 解碼器在跳到片段開始位置後，畫面會慢 3–5 格。失敗時同樣改用 CPU。這取代下文 High Speed 的 QSV decode 與 `hwdownload`。
- 輸出前讀取每支影片第一格的色彩空間；畫面沒有標示時才用檔案外層的標示（FFmpeg 不會把它傳給 HEVC／VP9 的畫面），RGB 影片一律視為 `gbr`。
- 顯示晶片解碼時加上 `-max_error_rate 0`：任何一格解不出來，就整段改用 CPU 重做，不讓前一格重複頂替。
- 單次處理的畫面分段識別碼包含 `colorVersion`。

## v0.93.0 片頭頁與左右欄

- 片段清單縮圖固定 16:9 黑底，一律完整顯示原圖，不裁切。
- 預覽框依素材的顯示比例，同時以可用寬度與高度計算大小；4:3、3:2、直式素材都完整顯示，並隨右欄變寬而放大，高度不超過視窗。
- 左欄變窄時，片段卡片改用小縮圖，工具列自動換行，裁切與聲音設定使用整張卡片的寬度。
- 「從其他資料夾選擇影片／照片」：依選取順序加入片頭，包含已在專案內的檔案（不重複建立素材）。少於 3 秒、超過片頭最長時間或段數上限的檔案會略過，其餘繼續加入。結果與略過原因顯示在「加入片段」區塊內，最多列 5 筆原因。
- 左右欄分隔線：片頭（清單｜預覽）、剪輯（素材｜預覽）、字幕（字幕清單｜預覽，以及 AI 設定側欄）、成品（清單｜詳細資料）可拖曳調整寬度。
- 操作：滑鼠拖曳；取得焦點後用左右方向鍵每次調整 2%，Home／End 到最窄／最寬；按兩下恢復預設寬度。
- 每頁各自記住左欄所佔比例，只存在這台電腦，不寫入專案；改變視窗大小或介面縮放時依比例調整。兩側都有最小寬度。
- AI 設定側欄改為浮動顯示時（視窗較窄），不顯示它的分隔線。
- 從未拖曳過的頁面，欄寬與先前版本相同。
- 大卡片縮圖完整顯示原圖；清單模式的 56×32 小縮圖維持填滿裁切，方便辨識。

## v0.93 轉檔診斷紀錄

- 成品頁最下方，以及輸出視窗有錯誤且沒有在轉檔時，顯示預設收合的「最近一次轉檔診斷紀錄」。展開或按「重新讀取」才讀檔，不輪詢；只能看，不會改動任何檔案，也不開放給 AI 助手指令或手機遠端。
- 資料來源是 render-state 資料夾中最近更新的 `*.diagnostics.ndjson`。逐行讀取，略過寫到一半的行；先濾掉 `RUNTIME_RESOURCE`、`DISK_USAGE`、`ADAPTIVE_PAUSED`、`WAITING_FOR_MEMORY`，再取最新 200 筆，並顯示略過的筆數。只有監測紀錄的檔案不算一次轉檔。
- 結果依最後一個決定性事件判斷：已完成、失敗、磁碟空間不足已暫停、尚未完成（進行中、已取消或中斷）。
- 轉檔完成時寫入 `RENDER_COMPLETED`；使用者取消但仍輸出已轉好的開頭、且沒有可續轉的完成片段時，寫入 `RENDER_CANCELLED`。之後紀錄改名為 `<checkpointId>.completed.diagnostics.ndjson`，只留最新 10 份。失敗或暫停工作的紀錄不改名、不自動刪除；「捨棄舊進度」仍會刪除該工作的紀錄。保留紀錄失敗時，不得讓已完成的輸出變成失敗。
- 隱私：不傳回紀錄檔的完整路徑，不顯示 FFmpeg 參數；內容中的 Windows 與網路路徑只留最後的名稱，不顯示 Windows 帳號資料夾名稱。

## v0.88 Continuous Subtitle Review Contract

- Review selection/editing is independent from the active subtitle. Only explicit seek changes the playhead; active text follows exact `startMs <= clock < endMs` and updates from the current draft without rendering the final video.
- Canonical project time drives proxy handoff, photo playback, overlay and active row. Preserve play intent across native ended/pause events, guard repeated handoff, and stop at the actual timeline end. Proxy overlap uses a cut-based ownership rule; it does not reproduce Final xfade pixels or guarantee gapless audio.
- Left review list independently scrolls to a 45% focus line; the right preview stays in place. Manual scrolling overrides following for four seconds. Space/arrow player shortcuts ignore text-entry controls; save does not seek.
- AI existing-subtitle checking is opt-in (OFF); per-cue human confirmation defaults ON. KEEP/EDIT proposals include actual provider/model, evidence, cue/context revision and persisted cursor. Pending decisions pause interactive processing; retry retains completed work. Newer manual edits win.
- External or legacy videos can import an existing SRT into an independent workspace. Project-linked review requires verified output provenance and compatible project time; intro/main relative clocks are not blindly combined. Review never rewrites a formal SRT. Explicit export backs up an existing destination before replacement.
- Live OpenAI single-cue review on 2026-10-03 returned billing/quota 429; no real AI suggestion or content-quality pass is claimed. Full test/package status and remaining limitations are recorded in `docs/V088_SUBTITLE_REVIEW_REPORT.md`.

## v0.87 Subtitle Recovery and Video-First Draft Contract

- Subtitle Studio content uses a flexible, vertically scrollable main region so toolbar controls cannot collapse the cue list; narrow layouts use one column. Existing project cues remain visible and separate from AI error state.
- A confirmed native video selection takes precedence for the current analysis job. The selected path and reason are persisted in its job checkpoint so retries do not silently switch media.
- `PROJECT_AWARE` is allowed only when successful output identity includes the current project ID and its duration is within `max(2,000 ms, min(10,000 ms, round(projectDuration × 0.001)))`. Otherwise use `VIDEO_FIRST`, analyze `0 → videoDuration`, and save an independent review workspace/draft. Independent drafts have no direct apply-to-project action.
- Recheck video size/mtime and project ID/timeline revision before saving. If the project changes, save the result as an independent draft; if the video changes, reject the mixed result. Never overwrite formal SRT during analysis.
- Model choices come from a dynamic provider catalog. Unknown capability is not represented as vision support; READY requires a real minimal JPEG plus strict JSON probe. Auto may try another model only for model-unavailable, confirmed unsupported capability, or qualifying per-model rate limit; manual selection, authentication, network, and insufficient-credit errors do not silently fall back.
- API model-list success does not prove image capability or subtitle generation. For v0.87, `/v1/models` succeeded but image/JSON analysis returned `HTTP 429 / credit_balance_exhausted`; live 3–5 minute subtitle generation and content review remain unverified. A bounded 180-second real-video frame test succeeded without modifying the master. Build, Windows package and packaged smoke passed; final regression status is recorded in `docs/VERIFICATION.md`.

## v0.86 AI Subtitle Draft Safety Contract

- 字幕分析影片優先選擇同 projectId 的最新成功 Final CONCAT，再退到最近成功 CONCAT，最後才使用人工選取的 MP4／MOV／MKV；取消、失敗、離線與空檔不可自動入選。舊 output history 沒有 projectId 時只可走 recent-render 相容退路。
- 人工選檔與自動選檔只執行 ffprobe／低解析取樣；不得改寫或重新 Encode Final Output。v0.85 release、來源、正式 SRT 與 Resume checkpoint 維持唯讀。
- OpenAI／ChatGPT 視覺分析結果一律為 `DRAFT`；未經人工確認不得進入正式 SRT export 或 burn-in。Provider 失敗與取消必須明示，且不得改寫既有正式字幕。
- OpenAI／Gemini API credential 只由 Main process 的加密 credential store 取得；不得保存於 project、Renderer snapshot、log、SRT 或分析 cache。ChatGPT/Codex 登入不等於 OpenAI API Key 或 API 額度。
- 固定取樣間隔限制 1–60 秒，Provider batch 限制 10–30 張。取樣點只供辨識，不可直接當作每 2 秒一筆字幕的 cadence。
- v0.86 release 與 v0.85 release 分離封裝；任何未通過完整回歸、build、package、packaged smoke 與內容 QC 的項目不得宣稱已完成。

## v0.85 Resume Artifact Relocation Contract

- Resume 相容性分析與實際 `concat:resume` 都會在舊絕對路徑遺失時，遞迴搜尋已登錄的 SceneryWalker TEMP roots；不因磁碟代號或資料夾層級改變而直接重建。
- 候選檔先依大小與完整檔名排序，再以 ffprobe 媒體屬性及 checkpoint SHA-256 驗證；驗證通過才建立 path-remap overlay。原 checkpoint JSON 與來源檔保持不變。
- 實際 Resume 會再次執行相同復原閘門；仍缺檔或驗證失敗時停止，不會把已驗證搬移片段送回 encoder。不同磁碟的絕對路徑可直接進入既有 concat/remux 流程。

## v0.84 Resume／TEMP Manual Recovery Contract

- v0.83 的確認搬移流程停在重新分析，沒有進入 `concat:resume`。v0.84 以最新 Storage Analysis 判斷 `READY_TO_RESUME`，確認容量足夠且相容性通過後才真正啟動續轉；自動續轉選項預設開啟。
- 手動搬移只掃描已登錄的 TEMP 根目錄，限制深度與候選量。可由內容指紋辨認更名／換磁碟的完成片段；正式重用前驗證 size、ffprobe 媒體參數與 SHA-256，再 copy-on-write 更新工作 checkpoint 及 immutable relocation registry。舊 checkpoint、來源與其他成品不可被覆寫。
- 備援槽不足時不能建議搬走全部完成片段；搬移計畫須顯示逐檔、來源、目的地及兩槽搬移後餘量，並依最新空間重新計算。若手動複製後 E/C 均有副本，不可假裝 E: 已釋出空間；原副本不得自動刪除。
- 本機的 67.547 GiB 是 10 個 level-1 4K H.264/AAC 中繼片段，不是 final-ready master。可重用這 10 段而不重編來源，但仍需 Base Master 的轉場／字幕／浮水印畫面處理及後續音訊／mux。
- 本版不宣稱已跑完真實長片。App 自動跨磁碟大型複製的即時 bytes/speed/ETA、copy-only Cancel、已驗證 duplicate 的明確刪原檔工作流及 Recovery Wizard 跨啟動保存仍未完成；不得把一般「處理中」文字冒充逐位元組進度。

## v0.83 TEMP／Resume Storage Contract

- 已設定的 Render TEMP 位置有逐槽可調、持久保存的 Soft Reserve。標準 E:／非系統資料碟預設 1 GiB，C: 系統槽預設 2 GiB；Soft Reserve 僅作排程與提醒，真正停止必須考量預估剩餘寫入、即時 free、磁碟可寫與 last-resort Hard Safety。兩者不能混稱 FFmpeg `ENOSPC -28`。
- Resume 前從現存 checkpoint 與同一份剩餘峰值模型建立 Storage Analysis；先判斷主要槽是否可容納，次選新工作轉到備援槽，必要時再提出完成片段搬移。搬移或清理不能由按「繼續」隱含授權。
- 搬移僅接受已完成、有內容指紋、再次通過 size／ffprobe／SHA 驗證的 Artifact。跨磁碟先複製到唯一 partial、驗證、無覆蓋發布，更新目前 checkpoint 與不可變 relocation registry 並讀回驗證，最後才可刪舊位置。任何早期失敗都保留來源。舊 checkpoint JSON 不覆寫；載入時可依內容指紋定位搬移後的片段。
- 路徑或 reserve 變動不進入 render identity；混合 E/C segment 以各自保存的絕對路徑供後續 concat。不能把兩槽 free 當單一大卷，也不能移動正在寫入的 partial。
- 舊版 TEMP 清理先有界盤點已註冊 SceneryWalker 根目錄。UNKNOWN、partial、仍由 Resume 引用、僅因檔名或版本較舊而懷疑重複的檔案均禁止刪。已命名 cache 仍須依賴證據與使用者確認才可清；此機器目前無已證明可立即清理的舊檔。
- 本機 v0.82 checkpoint 引用 E: 上 10 個已完成 MKV（67.547 GiB）。其內容不因 v0.83 發布而自動搬移、清除或重編；完整長片續轉尚未實測。

## v0.75 Canonical Audio Track Gates

- `AudioTrackGates` 是 Intro occurrence 與 Main clip 的共用四軌 gate：Original、Voice、BGM、SFX，預設全部 `true`。Main ordinary clips 以 `SourceAsset.id` 持久化；Main insertion 與 Intro 仍以各 occurrence 的 stable ID 持久化。
- Voice gate 不代表來源影片中的人聲；來源人聲屬 Original。現階段不存在獨立 narration asset，因此 Voice OFF 是明確的 no-op gate，保留未來 voice overlay 接點。
- `buildInsertionAudioPlan` 同時解析 Intro 與 Main ordinary/insertion occurrences。Preview、Final、轉出摘要不得另建 gate 規則。
- 同曲 BGM range 可跨 `bgm=false` occurrence；播放頭依 Project Timeline 繼續，只在關閉範圍套 25 ms gain ramp。SFX event 仍為獨立 track。
- Main-start cue 是獨立的全域 MAIN SFX event，預設 ON／650 ms，可設 100–3000 ms；不受 clip SFX gate 影響。Preview 與 Final 共同使用 `mainStartCueSpec`。
- picture/base master 不包含 global/insertion BGM、SFX、track gates 或 final DSP；post-audio 以 `-c:v copy` 套 source gate、BGM gate、SFX、cue 與 Audio Processing。只有 final audio signature 改變，Resume 不重編 video。
- schema 21 migration：所有既有 clips 的四軌 gate 補為 ON，保留 schema 20 `InsertionAudioSettings`，Main-start cue 補為 ON／650 ms。
- 剪輯播放器與輸出一致：正片照片的 SFX gate 關閉時不播拍照聲。

## v0.74 插入素材 Audio Plan

- `MediaInsertion.insertionAudio` 與 `IntroSuggestion.insertionAudio` 使用同一型別／sanitizer／UI，設定屬於 occurrence，不屬於來源資產。
- 照片 instance 預設 SFX ON、影片 OFF；`bgmTrackId` 未指定即不用 BGM。SFX 與 BGM 完全獨立。
- `InsertionAudioPlan` 是 Preview、Final FFmpeg 與轉出摘要的 Single Source of Truth；timeline start 已包含片段真實長度、Main 插入素材與轉場 overlap。
- 相鄰同曲 instance 合併 BGM range，播放位置跨照片／影片延續。範圍超過來源曲長時 Loop，並以 acrossfade 或有界 de-click 處理接點。
- picture/base master 先以成品 video codec＋FLAC 建立，且不含 insertion BGM/SFX。source audio、BGM、SFX 在單一 post pass 做 placement／gain／fade／loop、`amix`、Peak Protection，最後才做 Enhanced Stereo／Virtual Surround 5.1；video 固定 stream copy。
- `pictureBaseSignature` 與 `finalAudioSignature` 分離。每專案只保留最近一份經 size/hash/duration/codec 驗證的可重建 master，App 重開仍可復用；SSD 預估包含其容量，使用者可在轉檔頁確認後單獨清理。
- manifest schema 為 20；舊照片快門明確關閉保留，缺值照片按舊開關補預設，舊資料不自動開啟 BGM。

## v0.73 直式模糊填边与成功后电源动作

- Display Matrix 仍是每支素材方向的唯一事实来源。需要实际旋转且进入 blurred-fill 的 leaf input 不使用 QSV decode；它采用 CPU decode、`-noautorotate` 与唯一明确旋转，再进入 scale/crop/blur。QSV encode 保留。
- 硬解 frame 从 QSV surface 下载后必须先转换成 canonical planar `yuv420p`，再允许 `split`、`boxblur` 与 `overlay`；输出 canvas 必须完整覆盖且 rotation metadata 为0／不存在。
- 方向处理版本必须进入 preview cache 与 render checkpoint signature。修正不得以色彩遮罩、裁掉绿块或对所有9:16素材强制旋转代替。
- 成功后电源动作采用显式 opt-in，旧版或新安装预设关闭。触发事件仅为已验证 render success 或 YouTube 官方 API 完整 success；失败、取消、暂停、浏览器交接、partial完成均不属于成功。
- 动作固定为 Windows shutdown、Hibernate 或 Sleep。Main process 维护60秒倒数与实际执行，Renderer只能选择固定枚举或取消，不可传入 executable／argument／script。
- 转档和上传期间必须持有同一防睡眠 guard。新工作开始、资源仍 busy 或倒数期间出现新工作时，必须取消旧电源动作。关闭 UI 不得让倒数静默消失。
- 電源動作取消或失敗後的提示可由使用者關閉（`power-action:dismiss`，只把 CANCELLED／FAILED 改回 IDLE）；倒數中與執行中不受影響。

## v0.72 影片方向單一來源規格

- 每支影片的 visual orientation 必須由 coded dimensions 加 Display Matrix／rotation side data 計算，不得依檔名、`width > height` 或「9:16」全域硬轉。
- 所有 decode backend 使用相同 deterministic contract：FFmpeg input `-noautorotate`，原始 leaf frame 在 decode/hwdownload 後、任何 fps/scale/crop/pad 前套零或一次 canonical orientation filter。
- Physical portrait＋rotation 0 不旋轉；coded landscape＋matrix 90/270 交換 visual axes；180 只旋轉一次且不交換 axes。負角度必須與其等價正角度一致。
- Preview、Proxy、Intro、Main、Shorts、Segment Render、Final Render 必須讀同一 orientation resolver。已正規化 intermediate 的方向為 0，不可在 reduction/final stage 再轉。
- Upright proxy/intermediate/final 應 neutralize output rotation metadata。方向演算法版本必須納入 preview cache 及 render checkpoint identity，防止重用舊錯誤衍生檔。

## v0.71.0 字幕單筆行寬與位置微調

- 字幕單筆及批次行寬範圍統一為 6–60 字；中文預設 12、英文或中英混合預設 20 保持不變。
- 每個 `SubtitleCue` 可選擇保存輸出畫布的 X／Y 百分比座標。未設定時保持既有畫面中央 X=50% 與全域高低位置，因此舊專案畫面不改變。
- 單筆位置視窗提供上、下、左、右觸控／滑鼠按鈕；方向鍵每次微調 1%，Shift＋方向鍵移動 5%，範圍限制在安全畫布 5–95%。每次移動或恢復預設都經由 Main process 原子保存。
- 字幕 Preview 與最終 ASS 燒錄共用同一個 normalized position resolver；1080P／1440P、16:9／9:16 都只將相同百分比換算到對應畫布像素。
- SRT 標準不保存畫面位置；SRT 匯出的文字、換行與時間維持標準格式，X／Y metadata 只保存在 SceneryWalker 專案及燒錄流程。

## 手機遠端剪輯（取代 v0.70.0 的「不得任意 command」與「只限已準備的工作」）

- 手機頁有「剪輯」和「輸出」兩頁。剪輯只能執行 `command-catalog.ts` 標記 `phone: true` 的指令，不能指定檔案路徑，回應不含這台電腦的路徑。
- 手機可以選畫質、看過檢查結果與提醒並確認後開始輸出；暫停、繼續、取消維持原本的兩段確認路徑。
- 每次修改都帶手機畫面上的專案版本；電腦或代理先改過時拒絕並顯示最新內容。專案有變動時以 SSE 立即通知手機。
- 「記住手機，開啟 App 時自動啟動」預設關閉。打開後配對保存 30 天（磁碟只存雜湊）、固定使用 47830 埠；停止遠端控制或關閉此選項會忘記所有手機。
- 監聽區域網路位址，另有 Tailscale 時一起監聽；網路改變時約 30 秒內改到新位址。決策見 ADR 0074。

## v0.70.0 LAN Remote Control／即時音效預覽

- Remote Control 默认关闭，只绑定一个私人 LAN IPv4。Windows 显示 IP、port、一次性 QR；iPhone Safari 使用 responsive portrait UI。
- Remote state 必须与 PC 共用 Main-owned command/state source；REST 只送语意 command，SSE 传送带 revision 的最新 snapshot。断线不影响 FFmpeg，重连先恢复 snapshot。
- Start 仅执行 Windows 已 prepared 的完整 request／output token；不得提供远端文件浏览或任意 command。Pause 仅在 checkpoint-safe boundary 生效并显示 PAUSING／PAUSED；Cancel 必须双阶段确认。
- Pairing token 十分钟、单次、fragment-only；session 使用 HttpOnly SameSite=Strict cookie + CSRF，另强制 exact Host/Origin、私人来源地址、rate/body 限制与 expiry。外网不支持 direct port forwarding。
- 音效参数试听复用现有 Proxy Video，不重新 Encode 画面；从当前播放头处理约 20 秒唯读原始高品质音讯。A/B 保持同一 playhead，以 Proxy 为时钟，允许小于 120 ms 漂移后校正。
- Preview cache 与 Final 完全分离；key 必须包含来源 fingerprint、timeline revision、range、DSP 参数和版本，支持取消/debounce/latest wins、atomic finalize、TTL/LRU/size cleanup。Final 仍重读原始高品质音讯。

## v0.69.0 Audio Processing

- 輸出設定提供 Original Stereo 2.0、Enhanced Stereo 2.0、Virtual Surround 5.1；未確認授權前不使用品牌功能名稱。
- Virtual 5.1 標準 layout 為 FL、FR、FC、LFE、SL、SR，UI 必須揭露其為 Stereo 演算法模擬，不等同原生錄製 5.1。
- 5.1 codec 至少 AAC、AC-3、E-AC-3；YouTube 預設 AAC 5.1／48 kHz／384 kbps。
- 音訊空間處理與畫面 Render 分離；影片畫面完成後，以 video stream copy 只重做音軌與 mux。
- 正片中無音軌／聲學靜音的影片片段（安插實例與片頭片段不自動補，改由逐實例配樂設定處理）套用配樂頁第一首 BGM 後，也進入同一 Audio Processing。只補其他配樂沒蓋到、且至少 1 秒的空檔，並遵守正片配樂開關。
- A/B 試聽與 LUFS／Peak／Clipping 結果必須來自實際衍生檔分析；5.1 在雙聲道裝置只提供明確標示的 downmix compatibility monitoring。
- 原生多聲道不可再 Stereo-to-5.1 Upmix。第一版僅在單支原生多聲道時間段可安全 stream-copy 時保持；複雜混合時間線需阻擋並說明限制。

## v0.68.0 actual render elapsed timing

- 實際耗時從第一個 FFmpeg child 已成功建立 PID 才開始；來源檢查、資源警告、使用者確認與字幕前置處理不計入。
- 同一次執行從第一個 FFmpeg 啟動至完成、失敗或人工取消連續計時，包含分段 wave、記憶體等待、階段切換與 final concat；以 monotonic clock 計算，不用固定加五分鐘。
- Renderer 每秒只做本地顯示刷新。Main 在起點、每五分鐘 heartbeat 與 terminal 狀態寫入 checkpoint 及獨立 timing history，不增加 FFmpeg 工作。
- UI 分開顯示 `已耗時` 與 `預估剩餘`。完成顯示 `轉檔完成／總耗時`；失敗或取消顯示 `本次耗時`；Resume 完成另列 `累積總耗時`。
- `render-state.json` schema 2 保存 finalized cumulative time 與 active attempt 的 monotonic elapsed、startedAt、lastHeartbeatAt。Crash／App 關閉後只恢復至最後 heartbeat，最多容許五秒時鐘漂移；關機期間不計入。
- 完成或人工取消沿用既有規則清除可續轉 checkpoint，但 `<renderId>.timing.ndjson` 保留 terminal 記錄，取消耗時不會隨 checkpoint 一起刪除。

## v0.67.0 runtime-probed render pipeline

- 高速輸出優先 H.264，但 encoder 必須以實際 FFmpeg command 通過啟動測試；本機預設 `h264_qsv`，不是不可用的 NVENC。
- H.265 可選 `hevc_nvenc`、`hevc_qsv` 或 `libx265`；硬體失敗時明示原因並由使用者改選 CPU，禁止靜默 fallback。
- Normal 是 2→3→4 adaptive waves；高速模式可由本機 profile 從 3 起步。安全閘包含 Available RAM、6 GiB 系統保留、Commit、CPU、GPU 與 SSD。
- 1080P／1440P 在 leaf stage 正規化；後續 reduction 不重跑 scale/fps/pad。存在 xfade／字幕／浮水印／BGM／limiter 時 final 仍必須 filter＋encode。
- ETA 讀 FFmpeg progress，30 秒後 EMA 校正。checkpoint 每段記錄狀態、路徑、duration、profile、codec、resolution、fps、pixel/audio format、size 與 SHA-256。
- SSD 建議空間為 working estimate 加 `max(20 GiB, capacity×5%)`；建議餘量不足只警告，真正可能留下毀損檔時才阻擋。

## Scope

Windows-first read-only source organizer. The first visible workflow remains source selection, thumbnail/proxy preview, ordering, IN/OUT, Intro and preview MP4 output. Sources, SOP files and previous releases are never overwritten.

## v0.66.0 bottleneck-aware rendering

- Existing QSV modes already emit `hevc_qsv`／`h264_qsv`; CPU software modes remain explicit `libx265`／`libx264` fallback. Encoder selection is shown during execution.
- Source decode remains CPU in Normal mode. High Speed may attempt QSV decode only for declared H.264/AVC or H.265/HEVC inputs and inserts `hwdownload,format=nv12` before the unchanged CPU filter chain. Any QSV device/decoder/download failure retries that segment with CPU decode.
- Selected output resolution is applied at the leaf stage. Already-normalized intermediates do not repeat fps/scale/pad/color/zoom/audio resample at later reduction levels.
- High Speed uses the Normal graph bound with a four-job ceiling, but starts at no more than two. RAM, Commit and SSD gates can pause or lower the next wave; CPU/GPU headroom plus a measured ≥3% throughput gain is required to increase concurrency.
- Runtime UI reports Encoder, Decoder, CPU, GPU Encode, GPU Decode, RAM, FPS, speed, current jobs, SSD read/write, output/TEMP free space and work-file size. ETA is divided by observed FFmpeg speed.
- Final stream copy is intentionally ineligible while transition/filter/subtitle/watermark/BGM/master-dynamics output is required. Timeline, audio, subtitles, transitions, composition and source-read-only guarantees remain unchanged.

## v0.65.0 adaptive Normal Mode

- Normal Mode RAM budget is calculated from Total/Available RAM and live CPU/GPU load, with 10/14/18 GiB safe tiers instead of a fixed 4.3 GiB assumption.
- 24 GiB systems reserve at least 6 GiB; 32 GiB and larger systems reserve at least 8 GiB. The controller never consumes the reserve merely to reach a target number.
- Each FFmpeg filter graph is capped at 10 visual inputs. Independent intermediate batches may run concurrently and finish independently.
- Concurrency increases one job at a time only when a completed wave proves at least 3% throughput improvement and CPU/GPU/RAM retain headroom. Memory/commit pressure or saturation reduces the next wave after current jobs finish.
- Persistent diagnostics include CPU, GPU, total/available RAM, aggregate FFmpeg RAM, current jobs, FPS, speed and disk read/write throughput.

## v0.64.0 commit-safe rendering, resume and resolution profile

- Event Log evidence proves the observed OOM was Windows commit exhaustion: 64-bit FFmpeg reached about 45.86 GiB commit against an approximately 50.44 GiB RAM+Pagefile Commit Limit. Free SSD capacity is measured separately and is never inferred to be RAM.
- Main preflight owns system-resource capture and policy. It reserves `max(4 GiB, total RAM × 18%)`, computes a render RAM budget, selects bounded inputs/threads, and returns both low-memory and normal estimates. Low-memory uses 3–6 inputs; normal uses a larger adaptive batch capped at 16. Both avoid an unbounded all-project filter graph.
- Persistent checkpoint metadata and verified H.264 intermediates survive process/Windows restarts. A segment is reusable only after file existence, size, codec, duration tolerance and SHA-256 pass. Project revision and render-request signature prevent stale reuse. Final-only failure resumes at final concat.
- Runtime monitoring samples available RAM, FFmpeg working/private bytes, App memory, Commit, disk free and retained work files. New stages wait while Available RAM is below 2 GiB; user cancellation deletes the job, while App-close interruption preserves it.
- `render-profile.ts` is the output resolution source of truth. 1080P and 1440P map to 1920×1080 and 2560×1440 landscape, with swapped 1080×1920 and 1440×2560 portrait. Geometry normalization happens inside each source/stage filter before expensive composition; Preview and ASS subtitle layout consume the same profile without requiring full-resolution browser playback.
- Shared UI tokens define Primary／Secondary／Tertiary／Destructive hierarchy and blue／purple／pink／warning／danger states. Core render action remains the only Primary action in its footer; mode/resolution selection has explicit pressed state and keyboard focus indication.

## v0.63.0 dual render strategy and workload-based resource comparison

- Main and Intro output expose two mutually exclusive strategies. `LOW_MEMORY_SEGMENTED` remains the persisted default; `NORMAL` uses one filter graph. The selected Boolean is passed unchanged through preload/IPC to the existing `ConcatRenderService`; no timeline or content setting is derived from it.
- Every preflight returns both mode estimates from one disk/RAM snapshot and one canonical selection workload. The workload is resolved in Main from project `SourceAsset` metadata plus the exact ordered clip selections, insertion IDs, transition duration and generated Main-start-card count; Renderer cannot supply arbitrary source paths.
- Output bytes use duration × resolution/codec bitrate plus AAC and container allowance. Temporary SSD peak simulates the real partial output and recursive six-input H.264 intermediate lifecycle, including the moment a replacement is created before consumed intermediates are deleted. Final remaining disk is based on the finished output, while the existing 1 GiB reserve gate checks peak working footprint.
- RAM peak estimates live source decode queues, codec/FPS-weighted source frames, normalized output/filter buffers and actual maximum concurrent inputs. Normal mode uses every visual input; staged mode uses six, conservatively seven only when the generated Main-start card must stay with both boundary clips.
- Time estimates combine target codec/resolution realtime cost with duration-weighted source resolution, FPS and decode codec complexity, transition/input graph cost, insertion cost and every simulated intermediate stage/job. Values are explicitly approximate and do not claim benchmark precision.
- Orange/red SSD or RAM pressure remains advisory at selection time. Only insufficient disk reserve blocks actual start. Both pipelines preserve the same ordered clips and final render filters; actual FFmpeg integration verifies matching duration, resolution and codec.

## v0.62.0 preview/render parity and canonical inserted duration

- Subtitle Preview and ASS burn-in use one 854×480-authored style contract: identical wrap resolver, font-size/outline/shadow scaling, Microsoft JhengHei primary font, scaled horizontal margins, anchor growth direction and exact vertical percentage. Manual per-cue and global wrap limits are 6–60; automatic defaults remain Chinese 12 and English/mixed 20.
- An Intro segment's persisted IN/OUT is also its render IN/OUT. The 3–22 second range remains AI/balancing guidance and an orange UI warning only; it no longer caps or snaps manual changes. The editor keeps only source bounds and a 0.1-second step. Existing render preflight still reports when an extremely short segment cannot support the selected transition.
- Expanded grid Preview is composed on the output canvas rather than the source aspect. Main is 16:9; the shared policy also defines Shorts as 9:16. Portrait-on-landscape uses the same centered contain foreground plus same-source blurred fill decision as FFmpeg; landscape uses centered contain plus black pad. FFmpeg output composition is unchanged.
- `buildTimelinePlan` remains the sole output-time calculation. `buildMainTimelineGroups` only groups those exact render clips back onto their top-level anchor card, so inserted video/photo duration is included in the displayed source sum, transition-adjusted span, total duration and subsequent start times.

## v0.61.0 low-memory segmented render and guarded full-auto YouTube upload

- Main and Intro output default to a low-memory segmented mode. At most six visual inputs are normalized and joined per FFmpeg filter graph; large timelines are reduced recursively, then subtitles, watermark, BGM and final output codec are applied once at the final stage. Main-start-card boundaries remain adjacent while grouping so the existing transition semantics stay intact.
- Intermediate files use unique per-job folders beside the selected output, are verified as playable MP4, and are removed when consumed or after success, failure or cancellation. Disk preflight includes an explicit temporary-space allowance and the UI warns that the safer mode trades additional disk I/O and time for substantially smaller filter graphs.
- The output page places the Intro + Main option first. It is checked when confirmed Intro segments exist, opens the existing Main-start-card review, and remains user-switchable; no Intro content is invented when none exists.
- Main YouTube full-auto upload is default-on and uses the existing official OAuth/API path, never simulated Chrome clicks. It fixes audience to not made for kids, applies the explicit playback/thumbnail/title/description/chapter/channel/visibility review gate, and invokes the existing final upload action after the 60-second cancellation window.
- Full-auto upload stops before any network upload when the YouTube account/channel is not connected or mismatched, title/description/chapters/thumbnail validation fails, or no completed output exists. Upload remains unlisted by default; Chrome + Explorer handoff is still available after full-auto is disabled.

## v0.60.0 per-cue subtitle width and selected-range silence detection

- Every subtitle cue has an effective line width. With no cue override, Chinese-only text uses 12 characters per line; English or mixed Chinese/English uses 20. A per-row dialog exposes a native 6–60 number input (keyboard Up/Down and typed entry), saves immediately through the canonical subtitle manifest path, and can return the cue to automatic language defaults.
- Per-cue override wins over the optional global bulk override. Subtitle-page overlay, SRT serialization and ASS burn-in call the same shared resolver; translated English text therefore receives the English/mixed default when the cue and global profile are automatic.
- Manifest schema 18 persists the optional per-cue override. Older cues migrate with no synthetic value: their effective default is derived from current text, so later language edits remain correct until the user makes a manual override.
- Every VIDEO card and expanded preview shows a default-on selected-range auto-BGM switch; IMAGE assets never show it and never enter acoustic analysis.
- Before Intro/Main render, VIDEO clips with the switch enabled are measured over their exact source IN/duration using local FFmpeg `volumedetect`, with at most two analyzers running concurrently. No audio track or maximum volume at/below -50 dB is silent; louder content is not auto-dubbed. Results are cached by source preview fingerprint, range, analyzer version and threshold for the App session.
- Auto-dub uses the literal first item on the BGM page when it is a resolved local track, reuses its gain/fades, and is scoped to the silent clip's output range. Per-render BGM disable and per-clip opt-out remain authoritative. Detection and render read sources only; previous releases are unchanged.

## v0.59.0 silent auto-dub, grid output times, subtitle wrap fixes

- Silent VIDEO clips (no audio track) are auto-dubbed at render with the first READY BGM track laid under exactly their output range, reusing that track's volume/fades. The grid card shows a default-on 無聲自動配音 checkbox for silent videos; opting out keeps the clip silent. Applies to 片頭/串聯 renders when BGM is enabled; the result reports autoDubClipCount.
- Grid cards show each rendered clip's output time range (串聯後 mm:ss→mm:ss) computed from the canonical timeline plan with the active transition. Display settings add two switches: show/hide the ranges, and include/exclude the 片頭＋即將開始提示頁 lead time (estimated from current render defaults).
- Subtitle wrap fixes: the 每行字數 field no longer clamps while typing (raw integer committed, Main clamps 6–60 on save), and the preview overlay anchors multi-line blocks the same way as the burned ASS anchor (top-down / centered / bottom-up) so tall subtitles no longer drift off-screen.
- The dub flag is render-only metadata: toggling it never bumps the timeline revision and never triggers subtitle re-review.

## v0.58.0 adjustable subtitle width with true preview, transparent master bus

- Subtitle display format gains 每行字數: 6–60 manual override, blank means automatic width-derived wrap as before. The setting persists with the existing style preset and flows into ASS burn-in.
- The subtitle-page preview overlay wraps with the identical shared helper, so line breaks match the finished MP4 at any output resolution (wrap ratio is resolution-invariant by construction).
- Master bus no longer rides the program: acompressor threshold -6 dB ratio 4 → -1 dB ratio 2, so it only catches true peaks under the ceiling and preserves the contrast created by per-clip ducking. Measured on synthetic material: detector-band bursts still duck ≈4 dB, beds untouched, non-detector loud passages keep ≈1.9 dB more contrast than before, peaks still capped.
- Audio panel documents the most audible combination (6 dB + crowd preservation off) and states EQ/ceiling are subtle by design.

## v0.57.0 background render with concurrent subtitle work

- Concat/Intro render runs as a background job: pressing × closes the render window and returns to the main screen while encoding continues; the main-screen background-jobs banner keeps showing live percent.
- Reopening the render page while a render runs adopts it in monitoring mode (live progress, cancel still available, no second render can start); completion or failure is reported in place and the finished file appears in the output library.
- Subtitle review and SRT export stay fully usable during a render. The running render uses the project snapshot taken at start (store `getProject()` deep-clones), so later subtitle edits never alter the in-flight output; the UI states that the finished file reflects the content at render start.
- Explicit 取消產出 still aborts through the single-flight controller with the existing safe-finalize contract; closing the window never cancels.

## v0.56.0 immediate per-cue subtitle persistence

- Every visible subtitle row owns a native textarea and adjacent per-row actions: confirm, delete, move up and move down. Focusing or clicking the textarea must preserve normal native caret placement, selection, arrow navigation and text entry; row selection remains isolated on the numbered selector.
- Individual confirmation persists the current complete cue snapshot immediately through the canonical Main-process `setSubtitleCues` validation path. The UI reports success only after the manifest write returns successfully; a write failure leaves the edit dirty and visible with an error.
- Forced review does not advance to the next cue until the current confirmation write succeeds. Global confirmation toggles and Shift-selected confirm/unconfirm actions use the same immediate persistence contract. Deletion retains its explicit safety prompt and source-media isolation.
- Up/down is defined as moving subtitle content to the adjacent chronological slot within the same Intro/Main scope. The two cues exchange output time and source anchor fields, are both marked `DRAFT`, and are immediately persisted. This preserves deterministic timeline order while requiring a fresh picture/text review after the content position changes.
- The footer save action is retained only for unconfirmed free-form text/time edits. It is disabled when there is no dirty local edit and is not a prerequisite for any confirmation action.

## v0.55.0 versioned delivery, safe confirmations and subtitle review

- Every newly packaged Windows executable includes the semantic version in its filename: `SceneryWalkerSourceOrganizer-v<version>.exe`. The release folder remains versioned separately, so a user can identify the binary even after copying it elsewhere.
- Compact App confirmation overlays identify a non-destructive safe default. When they open, that button receives keyboard focus and the Windows pointer is moved to its center on a best-effort basis. Renderer coordinates are bounded to the owning window before Main converts them to a physical screen point; the helper runs without shell interpolation. Close confirmation defaults to `繼續剪輯`, never `確定關閉`.
- Per-cue Subtitle review requests only the selected source range as a low-resolution H.264 clip proxy instead of transcoding the complete 4K／HEVC source. Cache keys remain bound to source fingerprint and exact IN／OUT. A verified output fingerprint avoids repeated ffprobe startup on later cache hits; mismatch still triggers codec validation and rebuild.
- `強制重新校對` first re-derives selected cues against the canonical current Intro/Main plan, including order, IN／OUT and the selected 0.3／0.5／0.7-second transition. It then opens a per-cue human review queue with `一致，確認並下一筆`, `不一致，修改文字／時間`, skip and finish actions. This is an explicit visual check and does not falsely claim AI verified picture semantics.
- Timeline remapping refreshes `sourceOutMs` together with output time and `sourceInMs`, so the short review proxy always reflects the remapped cue duration. Images use their cached still preview.
- Manually adding an Intro video/photo or a saved zoom range preserves every existing segment IN／OUT and the configured Intro target duration. It no longer invokes equalized redistribution and no longer auto-increases the target. If the new range does not fit the remaining target capacity, the App stops and asks the user to explicitly shorten/remove a segment or change the target.

## v0.92.0 photos and their sound

- Accepted photos: JPG/JPEG, PNG, WebP, HEIC/HEIF, TIF/TIFF, BMP and AVIF. The file content decides the format, not its extension. The app stores the upright size, so a portrait phone photo counts as portrait.
- FFmpeg reads a photo directly when it can. HEIC/HEIF, AVIF, pictures that can hold transparency, animated pictures (first frame) and photos above 50 megapixels are decoded once into the app cache, at most 4096 px on the long side. Transparent parts become black. The source photo is never changed.
- Photos of older projects are measured again in the background. Finished pictures and unfinished exports stay usable when the film does not contain a photo that changed; a film with a transparent photo is rendered again, because older versions showed the colour hidden under it.
- A photo that cannot be read is refused at import with a reason, and never reaches the export. TIFF with JPEG compression inside is refused because FFmpeg decodes it wrongly. A JPG that was cut off halfway is still accepted.
- One camera sound is used for all photos. The user may choose an audio file; the app keeps its own copy, checks it by SHA-256 and can go back to the original. Without any sound file, previews and exports go on without it and say so before and after.
- 拍照音效延後：`ProjectManifest.photoSoundDelayMs`（0–1500 ms，0 時不存這個欄位，manifest schema 維持 21），整個專案共用一個值，從照片開始出現（轉場起點）算到音檔開始播放。讀取專案時超出範圍的值會夾回範圍內，格式錯誤的值視為 0；設定時超出範圍會拒絕。實際延後不超過「照片長度 − 轉場長度」，所以只會影響很短的片頭照片。
- 延後只移動 `PACKAGED_SHUTTER` 事件；BGM、正片開始提示音、片長與字幕時間都不變。它不屬於 picture/base master 的 key，改了只重做聲音，也不會讓已確認的字幕退回重新確認。片頭字幕預覽的快取 key 包含延後時間。
- 剪輯播放器依影片時間觸發（暫停、等待載入與跳轉都正確）；片頭預覽與照片試聽用可取消的計時器。音效檔本身的試聽只播原檔，不含延後。代理指令為 `photo_sound_set_delay`，手機不提供。

## v0.54.0 local audio protection and scoped BGM

- `AudioProtectionOptions` is a per-render, persisted preference contract. Current defaults enable the master switch, smooth voice/sudden-event ducking, distant-crowd preservation, scene-sound preservation, a gentle speech-band EQ, 6 dB maximum ducking, 1.5 dB EQ attenuation and a -1 dB peak ceiling. Accepted ranges are 3–24 dB ducking, 0.5–12 dB EQ (both in 0.5 dB steps) and -1／-2 dB ceiling.
- The detector is strictly local and acoustic: a 1–4 kHz band-pass of each source-audio stream drives `sidechaincompress`. Only the speech band (180 Hz–8 kHz, split by `acrossover`) is ducked; a dry floor plus the compressed wet path bounds the deepest reduction to the chosen value, and sound outside the band keeps its level. The threshold is 0.005 (-46 dBFS) in preserve-ambience mode and 0.00125 (-58 dBFS) otherwise, so quieter speech is lowered less, and steady ambience above the threshold is lowered even when nobody speaks. Preserve-scene-sound mode uses 45 ms attack and 500 ms release for smooth recovery. Voices are lowered, not removed, and other source sound in the same band is lowered with them.
- `aiVoiceSeparation` (off by default, ADR 0076) replaces the ducking filters with a local source-separation model: the separated voice is subtracted from the original by the chosen dB, so other sound stays untouched. It runs in a child process, needs a one-time 38 MB model download that is checked against a pinned SHA-256, and never uploads sound. When it is selected without the model, the render stops before it starts.
- Saved picture masters, audio passes and staged segments that hold ducked sound are keyed on the ducking filter version, so a newer version never reuses sound from older filters. Finished picture-only segments stay reusable. `PRESERVE_MULTICHANNEL` stream-copies the source sound and applies no protection.
- Optional 2.5 kHz equalization gently reduces speech intelligibility across the requested 1–4 kHz region. Final program audio passes through a compressor and `alimiter` at the selected -1 or -2 dB ceiling, covering broad-band sudden shouts, impacts and clipping risk as well as speech-band events.
- The App must not label acoustic inference as semantic privacy classification. It cannot understand speech content or reliably distinguish all screams, child cries, laughter, market calls, footsteps and other overlapping spectra. The UI exposes this limitation and requires a post-render listening pass. No audio is uploaded for this feature and no editable detector keyframe list is fabricated.
- `BgmScopeSelection` independently enables Intro and Main music for `CONCAT`. Both selected preserves the continuous existing mix. Intro-only truncates the MP3 plan at the actual start-card boundary and enforces up to a 1.5-second fade ending before the card. Main-only shifts the saved BGM timeline to the actual first-Main start after the card. Boundaries consume the selected 0.3／0.5／0.7-second transition style, including hard-cut behavior.
- All validation runs in Main. Renderer submits numeric settings and scopes only; FFmpeg values are bounded before filter construction. Sources and MP3 files remain read-only, output keeps the existing unique-partial／atomic-finalize contract, and render sleep protection remains active until cleanup completes.
- Main and Intro timing mutations continue through `syncSubtitlesToTimeline`: each cue anchors to a stable Intro segment, media insertion or source asset plus source-relative time, then remaps against the new clip duration, order and selected transition overlap. Unmappable cues retain text/time as `DRAFT`; no cue is silently deleted or reassigned to unrelated footage.
- Subtitle review exposes a confirmed `forceSubtitleReReview(scopes)` Main-process operation. It preserves cue text/times, leaves `REJECTED` cues untouched, marks selected non-rejected cues `DRAFT`, invalidates only the selected scope review revision and records a human-QC warning. Reconfirmation remains per cue or explicit batch, followed by normal save.

## v0.53.0 scoped preview output and subtitle visual parity

- The shared concat-output page has an explicit `CONCAT`／`INTRO` selector. `INTRO` emits only the selected Intro ranges, reuses the same codec, resolution, watermark, BGM, preflight, partial-file and cancellation safety contracts, and never silently includes Main clips.
- A completed Intro preview is an eligible YouTube test artifact. Chrome＋Explorer drag/drop remains the default handoff and the official YouTube API remains the secondary route. Both retain human confirmation and unlisted/private defaults. Intro is still blocked from BiliBili/TikTok Main-post handoff.
- Intro YouTube QA uploads start with an Intro-specific local title/description and do not silently attach the saved Main video's AI title, thumbnail or chapters. This prevents a short test clip from inheriting invalid Main chapter times or misleading publish copy.
- Standalone Intro output and the shared Intro selector expose the same opt-in subtitle burn control. Enabling requires confirmed, current `INTRO` cues; Main cues are excluded. Output history records remain `purpose=INTRO`.
- `SubtitlePreviewStyle.fontSizePx` is defined against the 854×480 subtitle-review canvas. The primary burn-in track consumes this exact profile and scales by output height (`fontSizePx × height ÷ 480`); the UI writes the same preference from either Subtitle review or the render page. Optional translated tracks keep their independent 1080p sizing and position.
- ASS cue placement uses transition-aware logical clip starts for Main and Intro, matching the canonical render plan. Subtitle-page text, render-page settings and output filters therefore no longer use conflicting size or overlap time bases.

## v0.52.0 transition-aware subtitle anchoring, large text and Gemini material vision

- Manifest schema 17 persists one canonical `timelineTransitionSeconds` value limited to 0.3, 0.5 or 0.7 seconds. Renderer preferences synchronize this value before output. Main/Intro timeline plans, AI subtitle placement, visual-material placement, subtitle duration gates, Intro subtitle proxy and publishing chapter duration consume the canonical transition-aware plan.
- Every Main/Intro timeline mutation captures the prior plan, anchors each cue to a stable Intro segment ID, media-insertion ID or source asset plus source-relative time, then maps it into the new plan. Moving or inserting a photo/video therefore moves its cue and shifts following cues. Changing the transition duration itself also remaps cues.
- Confirmed cue collisions introduced by a crossfade shorten the earlier cue when at least 100 ms remains. A cue that cannot be mapped or safely separated is retained as `DRAFT` with a review warning; text is never silently deleted and unrelated footage is never guessed as its source. Successfully mapped scopes advance their subtitle-review revision with the timeline revision.
- Every subtitle-list row exposes a native inline textarea. Focusing it selects that cue without taking over the caret; pointer caret placement, arrows, text selection and typing remain native, while the separate numbered button owns single selection and Shift contiguous multi-selection. Delete shortcuts ignore focused text inputs.
- UI text-size choices are 16, 18, 20, 22, 24 and 26 px. The last two are explicitly labeled 超大 and 特大 and persist through the existing local display preference.
- `GEMINI` replaces `GOOGLE_LENS_ASSISTED` in the material-analysis contract. Photos default to Gemini, while video accepts explicitly selected frames. The service sends only the derived JPEG frame to the configured Gemini model using the encrypted Gemini API key, requests strict JSON, and normalizes a short Traditional-Chinese subtitle, visual/object/location evidence, animal species/common name, species explanation, confidence and warnings.
- Gemini identification must remain evidence-bound: uncertain species use a broader group or `疑似`; no location or species may be inferred from a filename/topic alone. Missing credentials or provider errors are surfaced before any subtitle is inserted. ChatGPT/Codex visual analysis remains selectable as the alternate route.
- Every media render acquires a reference-counted Windows `prevent-app-suspension` blocker before creating output. Failure to activate the blocker prevents render start. The blocker is released only from the render `finally` path after success, failure or cancellation cleanup. While active, normal App close is disabled and the Windows session-end request is prevented; forced shutdown or power loss cannot be guaranteed by an application.

## v0.51.0 overlap review, render preflight and configurable AI density

- A material visual analysis result is never discarded solely because its proposed cue overlaps an existing cue. The result contract includes the editable draft plus the exact overlapping cue IDs, text and time ranges. Non-overlapping drafts may be confirmed immediately; overlapping drafts enter the manifest as `DRAFT` only after the user chooses to open Subtitle review.
- Subtitle review computes overlap pairs live within each Main/Intro scope. Both sides of every active overlap receive a red outline until their ranges no longer intersect. A still-overlapping cue cannot be confirmed individually or by batch; draft overlap is allowed as a temporary editing state, while two confirmed cues remain invalid.
- AI subtitle generation accepts a user-selected target of 1–300 cues, default 100. Sampling density is distributed within retained clips with a minimum readable slot; confirmed existing cues, short clips and unavailable timeline space may reduce the result. Higher values explicitly cost more analysis time and AI usage.
- Every user-facing Main, Intro, Clip and Shorts render requests a preflight estimate for output bytes, render time, current free bytes and estimated free bytes after completion. Main process repeats the disk-space check immediately before launching FFmpeg. A render is denied when its estimated output would leave less than the mandatory 1 GiB reserve.
- Shorts 預設使用 `H265_QSV`，並走相同的轉檔前檢查；對話框可改用 H.265 CPU（`H265`）。預設編碼器未通過實測時不會自動切換，只在按鈕旁說明並提供「改用 H.265 CPU（較慢）」。預估數字僅供參考，實際結果受場景複雜度、濾鏡、字幕、配樂、浮水印與系統負載影響。
- Shorts BGM (issue #72): Shorts are a reordered subset, so the BGM page's Main-timeline placement is never applied to them. The Shorts dialog picks "不加背景配樂" or one BGM-page track (default: the first usable track) plus a volume (default: that track's volume); the request carries `shortsBgm: { trackId, volumePercent }`, validated at the IPC boundary (unknown track or volume outside 0–300 is rejected). With a track, it plays from 0 for the whole output as one looped bed (default 180 ms fades, 120 ms loop crossfade) and replaces per-occurrence insertion BGM (no two songs at once); SFX and source audio are unchanged and silent-clip auto-dub never applies to Shorts. Choosing none sends `includeBgm: false` (no BGM at all). A request with neither field keeps per-occurrence insertion BGM and SFX as before, but still no page BGM. CONCAT/INTRO/CLIP are unchanged.
- Shorts 畫面範圍（v0.93）：整支 Shorts 共用一個 9:16 框，存在專案根層 `shortsFraming: { mode: "FIT_BLUR" | "CROP", centerXPercent: 0–100, centerYPercent: 0–100, sizePercent: 20–100 }`，與 v0.91 的欄位相同，manifest schema 維持 21。沒有設定過就沒有這個欄位，等同 `FIT_BLUR / 50 / 50 / 100`；在看不出差別的片段上調整時，保留已存的框中心。無效值在開啟專案時改成可用的值。`sizePercent` 相對於該素材能容納的最大 9:16 矩形，中心是素材轉正後寬高的百分比，框不會超出畫面。
- `CROP` 的處理順序：轉正 → 裁切 → 縮放到輸出尺寸 → 調色 → 局部放大 → 轉場 → 字幕與浮水印；因此局部放大的中心是相對於 9:16 畫面。`FIT_BLUR` 維持完整畫面加同源模糊背景。
- 輸出以轉檔要求中的 `shortsFraming` 為準，不讀專案目前的值，續轉的工作會維持開始時的框；`FIT_BLUR` 不寫入要求。移動 Shorts 的框不會讓正片已完成的畫面失效，也不會讓字幕需要重新檢查。每次拖曳結束算一次儲存與一個復原步驟。
- Shorts 不限制長度；超過 3 分鐘只提醒。舊要求中的 `shortsMaxDurationSec` 會被忽略。
- Shorts 不能輸出時，按鈕旁只顯示一個原因，依序為：沒有片段、拿不到輸出位置（可重試）、來源讀不到、照片不在 3～7 秒、片段短於轉場所需、編碼器不可用（可重試）、資源檢查未通過（可重試）。輸出失敗的訊息保留到下一次開始輸出為止。

## Canonical project state

- `ProjectManifest` is the persisted source of truth; schema 17 migrates older manifests without dropping fields.
- Main and Intro timeline revisions and subtitle review revisions are tracked independently.
- `ProjectStore` emits `project:changed` after every persisted mutation. Renderer state replaces only the canonical snapshot; changing project while a background job is running is blocked with an owning-project message.
- Background jobs carry `projectId`, project name and timeline revision for auditability.

## Subtitle and AI rules

- AI knowledge subtitles use Codex/ChatGPT login fallback when OpenAI API billing is unavailable; speech transcription remains opt-in.
- AI regeneration modes: fill blanks, preserve human edits, or replace AI cues in the selected scope. Manual/imported/user-edited cues are protected.
- Subtitle burn-in is per-output and opt-in. The checkbox can always be cancelled before render; enabling requires confirmed, current cues for the selected Main or Intro scope.
- Burned-in subtitles are video pixels and are never edited in place. Subtitle-only corrections create a new output from a clean no-subtitle video or the read-only sources; old MP4 outputs are not overwritten. SRT or a future soft-subtitle track may be replaced without video re-encoding.
- AI-generated subtitle cues are persisted as `CONFIRMED` immediately. The subtitle review page offers a visible all-scope confirm/unconfirm toggle, selected-cue confirm/unconfirm/delete actions, and a per-cue delete button. Shift selects a contiguous range for batch actions; deleting a cue only removes it from the manifest.

## Timeline and output

`src/shared/timeline-plan.ts` is the deterministic plan layer used for output position, overlap duration, subtitle mapping and BGM clipping. Proxy files remain derived cache and never become formal sources.

## Editing UX

All millisecond fields use the shared minute/second/millisecond editor. The renderer exposes autosave state and protects dirty Subtitle/BGM drafts when a canonical project snapshot arrives from another window or background job.

The main screen exposes eight workspaces grouped into five tabs (see 剪輯畫面 above): sources/order, Intro, BGM, subtitles, project watermark, preview/output library, publishing settings, and AI publishing assets. Per-material edits are made under the player or in 更多設定, which opens the detailed safe editors. Output pages use the shared compact OutputLibrary provider for recent files and actions. As of v0.41.0, `useOutputLibrary` and `OutputRecordActions` are the shared query/action layer for Concat, Intro, subtitle and global output views; global registration/removal and platform handoff remain owned by OutputHistoryModal.

On the Subtitle workspace, the shared Intro preview history is collapsible and defaults to collapsed so it cannot consume the synchronized video review area. The Intro workspace keeps the history expanded as before. Expanding the Subtitle history mounts the same shared `OutputLibrary`, so playback, reveal and copy actions remain canonical.

## v0.42.0 incremental fix

The permanent-subtitle checkbox is explicitly reversible before rendering. A saved enabled preference remains visually and functionally actionable even when the current project has no confirmed cues or requires subtitle review; turning it off is always allowed and persists `enabled: false`. Enabling still requires confirmed, current subtitles. The source files and existing output are never modified by this setting change.

## v0.43.0 publishing vertical slice

v0.42.0 contained partial domain/IPC scaffolding only. v0.43 adds the visible seventh `AI 發布素材` workspace, editable topic snapshot, title/description/hashtags/chapter review, external-AI prompt copy/paste validation, traceable thumbnail candidate editing and local 1280×720 render/import path, plus a visible Intro-to-Shorts flow. Shorts explicitly validates selected Intro segments and writes `purpose=SHORTS` output history records. YouTube upload accepts a selected thumbnail only after final user confirmation; `videos.insert` success and `thumbnails.set` failure are reported separately with retry.

Remote publishing-material generation remains honest: the current service uses a traceable local fallback/template after an account diagnostic and does not claim an unimplemented model response as Structured Output. AI image generation is not claimed; only source-frame composition or user-imported JPG/PNG is used.

## v0.44.0 true AI generation contract

OpenAI Responses (`store:false`, active vision model, strict `json_schema`) now receives only the topic/context, canonical transition-aware timeline summary and three low-resolution cached candidate frames. If the active API account fails, the service attempts the Codex/ChatGPT CLI provider with `--ephemeral --ignore-user-config --sandbox read-only --output-schema`; only when both providers fail is the result labeled `LOCAL_FALLBACK`. Provider/model and complete failure reasons are persisted in warnings. External AI paste-back uses the same full schema and validates candidate IDs and chapter rules. AI image generation remains disabled; thumbnail generation is local composition or user JPG/PNG import.

## v0.45.0 YouTube final review gate

The upload payload is composed once from the selected title, Chinese description, English summary, chapter time codes and hashtags. Chapter text and hashtags are reserved ahead of prose when enforcing YouTube's 5,000-character description limit. The upload workflow has a separate final-review step that streams only the selected OutputHistory MP4 and the current manifest's selected thumbnail. It displays the exact text payload, channel, privacy, audience setting and chapter status, and requires an explicit human review checkbox before `youtube:upload` can be invoked. YouTube transcoding, copyright and community checks remain authoritative in YouTube Studio.

## v0.48.0 project watermark and visible AI publishing results

Watermark settings are canonical project state in schema 16. The verified Caota Sand Dunes default is Chinese `漫步\n風光` at lower-left and `SceneryWalker` at lower-right, scaled from a 1080p baseline of 51/41 px and 63 px safe margins. The default cadence starts at 0 seconds, repeats every 360 seconds, stays visible for 15 seconds and fades in/out for 1 second. Text and box opacity default to 82% and 24%. Main-complete output and standalone Intro are enabled by default; Shorts is explicit opt-in. Main-process normalization requires distinct lower corners and validates every timing/opacity/size limit. The final drawtext pass is applied only to new output after optional subtitle composition.

AI publishing visual candidates now prioritize the exact midpoint of selected Intro ranges, then fill from the canonical Main timeline. Candidate extraction creates three traceable, low-resolution analysis frames at their declared source time codes. OpenAI/Codex prompts include the topic, story promise, Intro order, Main timeline and candidate origin, and explicitly ask titles and thumbnail concepts to reflect the opening visuals. After any provider result—including honest local fallback—the App builds three local 1280×720 thumbnail previews from the referenced source frames. The scrolling result summary immediately shows provider, selected title and selected thumbnail; remote AI image fabrication remains out of scope.

## v0.49.0 upload handoff, codec, publishing review and species evidence

- The default YouTube handoff opens the official upload page in Chrome, copies the indexed latest Main MP4 path and asks Windows File Explorer to select that exact file. The human performs the actual cross-application drag and final YouTube publish action. The existing OAuth/API flow remains an explicit secondary choice and retains its final-review gate.
- New render preferences default to H.265/HEVC (`libx265`, `hvc1`) with H.264/AVC as the compatibility option. The chosen codec and the per-render watermark choice are validated in Main, persisted in user preferences/output history, and sent explicitly by the Renderer. Watermark is checked by default; opting out affects only the new output.
- Watermark settings use responsive auto-fit grids, width containment and wrapping footer actions so narrow windows do not overlap or cover controls.
- Codex/ChatGPT is the primary publishing-material generator. OpenAI API is a fallback on the same OpenAI path; optional Gemini 2.5 Flash is a second reviewer that can recommend only an existing generated title ID and thumbnail ID. Gemini failure never discards or relabels the ChatGPT result.
- The publishing workbench presents selected output, titles and visible thumbnails before description/chapters/advanced paste-back. Title prompts require distinct, scene-specific candidates within 100 characters; thumbnail copy is brief and composition-aware while remaining tied to traceable source frames.
- Subtitle story-frame evidence may include `animalSpecies` and `speciesExplanation`. Empty means no animal detected. Uncertain sightings must use a broader class or `疑似`, reduce confidence and add a warning; no species fact may be invented from topic text alone.

## Verification baseline

Run `npm run typecheck`, `npm test`, `npm run build`, `npm audit --audit-level=high`, `npm run package:win`, and `npm run smoke:packaged`. See `docs/VERIFICATION.md` for the release record.

## v0.50.0 GPU render and material visual-subtitle workflow

- New renders default to Intel Quick Sync Video (QSV) H.265/HEVC (`hevc_qsv`, MP4-friendly `hvc1`). GPU H.264 (`h264_qsv`) is also available; CPU H.265/H.264 remain explicit fallbacks. The selected encoder is persisted and recorded in output history. Existing legacy preferences are preserved until the user changes them.
- The render UI labels GPU versus CPU choices clearly. The current Windows machine was verified with one-second synthetic H.265 QSV and H.264 QSV encodes; actual project renders still require normal media, filter, transition, subtitle, BGM and watermark QC.
- Each photo card has a checked-by-default visual-analysis option. The user opens the material analysis panel, chooses Main or Intro, and receives an editable subtitle draft containing visual summary, location, visible objects, animal species when supportable, species explanation and source time evidence.
- Each video card can open the same panel and accept one or more source-relative frame times (`mm:ss`, `hh:mm:ss` or decimal seconds). Exact selected frames are extracted into a derived storyboard and analyzed without modifying the source. The current IN/OUT/Intro range is enforced before analysis.
- ChatGPT/OpenAI is the default analysis route with Codex/ChatGPT login fallback. Google Lens is an explicit manual-assisted route: the App opens Lens, the user performs the external selection and pastes the observation back, and ChatGPT/Codex simplifies it. The App never silently uploads local files to Lens.
- Analysis results remain `DRAFT` until the user edits text/time and presses “確認並加入字幕頁”. Only then are cues saved as `CONFIRMED`; all existing subtitles remain untouched. Overlap, out-of-range times and provider failures are surfaced instead of silently inserting content.
- Visual-analysis cache, frame evidence and provider warnings are stored under App Data. Source media, SOP files and existing MP4/SRT outputs remain read-only and are never overwritten.
