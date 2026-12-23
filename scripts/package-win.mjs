import { packager } from "@electron/packager";
import { runtimePackageIgnore } from "./package-runtime-filter.mjs";
import { createHash, createPublicKey } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = fileURLToPath(new URL("..", import.meta.url));
const packageMeta = JSON.parse(await readFile(path.join(appRoot, "package.json"), "utf8"));
const outputRoot = path.join(appRoot, "release", `v${packageMeta.version}`);
const executableName = `SceneryWalkerSourceOrganizer-v${packageMeta.version}`;
// Release packaging must not depend on a developer's drive letters or old release folders.
// Supply the licensed, checksum-pinned source in assets/ or via an explicit environment variable.
const shutterFromEnvironment = process.env.SCENERYWALKER_SHUTTER_MP3?.trim();
const shutterCandidates = [
  shutterFromEnvironment ? path.resolve(shutterFromEnvironment) : undefined,
  path.join(appRoot, "assets", "camera-shutter-click-14671.mp3"),
].filter(Boolean);
const dunesShutterSource = shutterCandidates.find((candidate) => existsSync(candidate));
const dunesShutterHash = "0AC71ECABF302784F5FFB9483C2939C46B1784AA0D016A322CB6D1A0ECA07B93";

if (!dunesShutterSource)
  throw new Error(
    "找不到已核准的快門音效。請從 https://pixabay.com/sound-effects/technology-camera-shutter-click-14671/ " +
      "下載並核對 SHA-256，存為 assets/camera-shutter-click-14671.mp3，或設定 SCENERYWALKER_SHUTTER_MP3。未提供驗證素材前禁止封裝。",
  );
const shutterBytes = await readFile(dunesShutterSource);
if (createHash("sha256").update(shutterBytes).digest("hex").toUpperCase() !== dunesShutterHash) {
  throw new Error("沙丘前案相機快門音效雜湊不符，已停止封裝。");
}

const appPaths = await packager({
  dir: appRoot,
  name: "SceneryWalkerSourceOrganizer",
  executableName,
  platform: "win32",
  arch: "x64",
  out: outputRoot,
  overwrite: true,
  asar: true,
  prune: true,
  electronZipDir: process.env.ELECTRON_ZIP_DIR?.trim() || undefined,
  ignore: runtimePackageIgnore,
});

if (appPaths.length !== 1) {
  throw new Error(`預期產生一個 Windows App，實際為 ${appPaths.length} 個。`);
}

const outputPath = appPaths[0];
await mkdir(outputPath, { recursive: true });
const soundAssetDirectory = path.join(outputPath, "resources", "assets");
await mkdir(soundAssetDirectory, { recursive: true });
// The signing private key is never bundled. The public trust anchor is selected at release build time.
const updatePublicKeyPath = process.env.SCENERYWALKER_UPDATE_PUBLIC_KEY?.trim();
if (updatePublicKeyPath) {
  const publicPem = await readFile(updatePublicKeyPath, "utf8");
  const key = createPublicKey(publicPem);
  if (!publicPem.includes("BEGIN PUBLIC KEY") || key.asymmetricKeyType !== "ed25519")
    throw new Error("更新驗證金鑰必須是 Ed25519 公開金鑰 PEM。");
  await writeFile(path.join(soundAssetDirectory, "update-public-key.pem"), key.export({ type: "spki", format: "pem" }));
}
await copyFile(dunesShutterSource, path.join(soundAssetDirectory, "camera-shutter-click-14671.mp3"));
// AI voice lowering: the native runtime is shipped, the model is downloaded by the user inside the app.
const voiceDirectory = path.join(outputPath, "resources", "voice-separator");
for (const name of ["sherpa-onnx-node", "sherpa-onnx-win-x64"]) {
  const source = path.join(appRoot, "node_modules", name);
  if (!existsSync(source)) throw new Error(`找不到 AI 降低人聲的執行元件 ${name}，請先執行 npm ci。`);
  await cp(source, path.join(voiceDirectory, "node_modules", name), { recursive: true });
}
await writeFile(
  path.join(voiceDirectory, "來源與授權.txt"),
  [
    "sherpa-onnx (k2-fsa) — Apache License 2.0 — https://github.com/k2-fsa/sherpa-onnx",
    "ONNX Runtime (Microsoft) — MIT License — https://github.com/microsoft/onnxruntime",
    "模型不隨程式附上，由使用者在 App 內下載：",
    "Spleeter 2 stems (Deezer) — https://github.com/deezer/spleeter",
    "ONNX 轉換版 — https://huggingface.co/csukuangfj/sherpa-onnx-spleeter-2stems-fp16",
  ].join("\r\n"),
  "utf8",
);
await copyFile(
  path.join(appRoot, "scripts", "benchmark-render-modes.ps1"),
  path.join(soundAssetDirectory, "benchmark-render-modes.ps1"),
);
await writeFile(
  path.join(soundAssetDirectory, "相機快門音效來源與授權.txt"),
  [
    "Camera Shutter Click — Kodack (Freesound) / freesound_community",
    "Source: https://pixabay.com/sound-effects/technology-camera-shutter-click-14671/",
    "License: https://pixabay.com/service/license-summary/",
    "SHA-256: 0AC71ECABF302784F5FFB9483C2939C46B1784AA0D016A322CB6D1A0ECA07B93",
    "",
    "This copy is bundled as a functional sound effect for photo appearances in generated preview videos.",
  ].join("\r\n"),
  "utf8",
);
await writeFile(
  path.join(outputPath, "使用說明.txt"),
  [
    `SceneryWalker 素材整理 v${packageMeta.version}`,
    "",
    `啟動：雙擊 ${executableName}.exe`,
    "",
    "來源安全：",
    "- App 只讀取選取的影片與照片。",
    "- JPG／PNG／HEIC 等照片預設顯示 5 秒，每張可選 3–7 秒，並依原始橫直比例放大預覽。",
    "- 照片設定時長會用於總體預覽與串連 MP4；不裁切、不拉伸來源。",
    "- 每張照片預設套用沙丘前案的相機快門音效，可在照片卡片個別關閉，也可換成自己的音效檔。",
    "- 影片卡片可把專案內照片或其他影片安插到指定保留時段；主影片會非破壞性拆分，插入素材不會重複播放。",
    "- 安插視窗可切換既有來源資料夾，也可直接加入其他資料夾；新素材先留在待決定，確認安插前不會混入正片。",
    "- 插入影片有獨立 IN／OUT 雙把手；同一安插點可接續多張照片／影片並調整先後。",
    "- 安插、排除、片段與音量時間使用分／秒雙欄；起點分鐘按 Enter 會前進到起點秒數，再到終點分鐘。",
    "- 左上角「檔案」可另存命名或開啟 .swproj；專案檔保存全部設定，但不打包來源或 cache。",
    "- 從正片或片頭移除只改專案引用，不會刪除磁碟來源、proxy 或 metadata；最近移除可恢復。",
    "- 縮圖與低解析 preview 位於 App 專屬快取；新工作依 Render TEMP 磁碟優先順序選址，不能作正式輸出。",
    "- 依目前排序可產生串連預覽，交接疊化可選 0.3／0.5／0.7 秒。",
    "- 串連／片頭輸出可選低記憶體、一般或高速轉檔；高速模式優先 Intel QSV 編碼與相容來源的硬體解碼，失敗自動回退 CPU。三種模式都保留動態記憶體／Commit／SSD 安全閘與失敗續轉。",
    "- 網格內可播放影片，並以雙把手設定每支影片的 IN／OUT。",
    "- 網格影片縮圖左鍵會直接依副檔名設定用外部播放器開啟唯讀意圖原檔；照片縮圖仍在 App 內等比例放大，其他卡片按鍵不變。",
    "- 程式上方「Aa 設定」可調整全介面文字與 75%–150% 整體縮放；也支援 Ctrl＋滑鼠滾輪、Ctrl＋上下鍵／加減號及 Ctrl+0，並在下次開啟時恢復。",
    "- 網格／清單、輸出解析度、疊化、片頭串接、上傳準備、YouTube 可見度及各類選檔資料夾會沿用上次設定。",
    "- 網格卡片可用滑鼠左鍵長按後拖曳；移動中順序數字即時更新，放開後保存。上移／下移按鈕仍可使用。",
    "- 程式上方會顯示版本，並提供復原／重做按鈕；也可使用 Ctrl+Z、Ctrl+Y。",
    "- 可攜版 EXE 檔名會包含版本；App 小型確認視窗會把鍵盤焦點與滑鼠游標放在安全預設按鍵，關閉確認固定停在『繼續剪輯』。",
    "- 放大預覽提供精確播放頭；可設定多個正片排除區段，重疊／相鄰區段保存時自動合併。",
    "- 網格卡片的片段／音量／安插按鈕採精簡單列，上移／下移使用圖示；完整說明仍可由提示與鍵盤讀取。",
    "- 片段、音量或安插已有保存設定時，按鈕會分別以琥珀、青色、綠色及『已設』文字明顯標示。",
    "- 網格詳細資料壓縮為兩行；相鄰素材前綴與日期一致時優先顯示檔名尾端時間／流水號，不一致時優先顯示檔名前端。完整名稱仍可由提示查看。",
    "- 網格的『編碼』標籤固定左右橫排，不會再被 codec 值擠成上下兩字。",
    "- MOV 代理使用 preview-v3：iPhone HEVC MOV 優先走較穩定的軟體解碼，輸出 H.264/AAC MP4；新檔與 cache hit 都會驗證 codec、尺寸與時長，損壞舊代理會局部重建。",
    "- 片段時段編輯整合局部放大、固定時段、片頭加入與 4K 輸出；使用者放大量為 0%–300%，0% 代表不改構圖，另有四組銳利化／消噪預設。",
    "- 新片段時段預設勾選加入片頭；保存後會顯示實際順位，可直接前往片頭確認。也可開啟該時段的 4K MP4 輸出確認頁，真正輸出仍需按 OK。",
    "- 片頭影片／照片的 IN／OUT 與秒數可超出 3–22 秒建議範圍；超出只顯示橘色提醒，不會回彈或自動改值。",
    "- 片頭預覽與輸出都完整保留所選 IN／OUT，不再依每段建議秒數截短；編輯只保留來源邊界與 0.1 秒步進，極短片段會由轉出預檢提示疊化需求。",
    "- 從網格加入片頭時，片頭目前目標時間會自動增加該片段秒數，避免短目標阻擋。",
    "- 正片排除時間不會輸出黑畫面或靜音占位，也不影響獨立的 Intro 片段。",
    "- 串連與 Intro 預覽可選 360p／480p／720p／1080p／1440p（2K）／4K；新安裝預設 1080p。Shorts 可選 1080×1920 或 1440×2560。",
    "- 轉檔前會檢查 RAM、Pagefile、Windows Commit、TEMP 與輸出磁碟；執行中顯示 Encoder、Decoder、CPU、GPU Encode/Decode、RAM、FPS、speed、Current Jobs、SSD/TEMP 與動態剩餘時間。",
    "- Render TEMP 預設 E: 主要、C: 使用者 TEMP 下的 SceneryWalker 資料夾備援；兩槽可改位置與順位。主要槽不足時只把下一個工作改派備援，已完成片段不搬移。",
    "- 實際耗時從第一個 FFmpeg 工作正式啟動後起算，與預估剩餘時間分開顯示；每五分鐘保存，失敗、取消與 Resume 後的本次／累積耗時都不會因關閉 App 而歸零。",
    "- 已完成分段會以 codec、duration、size 與 SHA-256 驗證並保存；失敗、App 關閉或 Windows 重開後可續轉，final concat 失敗不會重編完成片段。",
    "- 音訊可選 Original Stereo 2.0、Enhanced Stereo 2.0、Virtual Surround 5.1，或在安全條件成立時保持原始多聲道；Virtual 5.1 是演算法模擬，不等同原生錄製的 5.1。",
    "- Virtual 5.1 可輸出 AAC／AC-3／E-AC-3、48 kHz；YouTube 預設 AAC 384 kbps。A/B 試聽在雙聲道設備使用清楚標示的 5.1→Stereo 相容性監聽。",
    "- Enhanced／Virtual 音訊是在已完成影片後獨立處理，影片 stream copy 不重新編碼；若音訊階段失敗，Resume 可沿用已完成的影片 master。",
    "- 正片安插與片頭的每次照片預設啟用相機快門 SFX；SFX 與 BGM 可獨立複選。同一首 BGM 會跨連續照片／影片延續播放，短曲會以平滑循環補足。",
    "- 放大預覽若同一來源有多個插入實例，會要求先選擇實例才套用該次 SFX／BGM，不會猜測，也不會把一個實例的設定套到另一個。",
    "- 『遠端控制』由使用者開啟：手機掃 QR Code（十分鐘內有效、只能用一次）後可以剪輯、看預覽、開始輸出和控制進度；手機斷線不會中止輸出。",
    "- 在家用同一個 Wi-Fi，外出時兩邊都開 Tailscale；不要把連接埠直接開放到網際網路。手機看不到這台電腦的資料夾。",
    "- 更新：設定 → 版本與更新。更新後從原來的捷徑開啟也會是新版；想改回這個版本，請以 --this-version 參數啟動。",
    "- Audio Processing 可沿用既有 H.264 Proxy Video，並從目前播放頭建立約 20 秒原始高品質音訊試聽 cache；A/B 保留同一播放頭，Preview cache 不用於正式輸出。",
    "- 正片、片頭與 Shorts 轉檔預設 H.265／HEVC；若舊裝置無法播放，可改選 H.264／AVC。",
    "- 所有 MP4 轉檔預設啟用本機人聲／突發聲音保護：可調 3–24 dB 平滑壓低（一般或 AI 降低人聲）、1–4 kHz EQ 與 -1／-2 dB Peak Ceiling；只改新輸出，不改來源音軌。",
    "- 這是聲學能量判斷，不會把音訊上傳，也不能理解談話內容是否真的私密；請在輸出後人工聽檢。",
    "- 串連預覽頁可切換『正片預覽』或『僅片頭預覽』；片頭也可選擇嵌入已確認字幕，完成後以 Chrome 拖放或 YouTube 官方 API 作不公開測試上傳。",
    "- 每次轉檔的浮水印預設勾選；取消只影響該次新 MP4，不清除專案浮水印設定。",
    "- 獨立浮水印頁預設沿用草漯沙丘版式：中文『漫步／風光』左下、英文『SceneryWalker』右下；顯示間隔、停留秒數、淡入淡出、透明度、邊距、位置與套用範圍皆可調整。",
    "- 浮水印只在建立新 MP4 時套用，不會改寫來源或舊成品；正片完成輸出與獨立片頭預設啟用，Shorts 需自行勾選。",
    "- AI 精彩片頭先採本機短區段抽樣；設定 OpenAI API 後，再以短音訊與低解析故事板比對人物、事件、地點與主題。片段預覽依原素材橫直比例完整顯示。",
    "- AI 發布素材優先以已選片頭的實際時間點判斷標題與縮圖，再由正片補足；產生後會直接顯示標題候選與三張 1280×720 本機合成縮圖。",
    "- AI 發布素材以 Codex／ChatGPT 主生成；可選 Gemini 第二次復核。Gemini 只建議既有候選，不取代主結果。",
    "- 片頭每段最高秒數預設 15 秒，可設 3–22 秒；套用後各段會在來源可用範圍內盡量均分，改動會保存並於下次開啟同一專案時沿用。",
    "- 片頭片段標題列可用滑鼠拖曳重排，順位即時更新，放開後保存；往前／往後按鈕仍保留。",
    "- AI 片頭可加入文字指示並指定一支優先基底影片，再依總片頭時間與每段上限重新分析；4K 預覽實際輸出 3840×2160。",
    "- 字幕工作台可匯入 UTF-8 SRT，之後逐項修改開始、結束與文字；匯入不會改寫來源字幕檔。",
    "- 正片與片頭產出頁底部會顯示曾經輸出的檔案，點選檔名即可依外部播放器設定播放。",
    "- 片頭預覽優先直接播放唯讀原始素材；預設按順位整體循環到最後再回第一段，也可切換單段循環。內建 codec 不支援時才由使用者切換快速短代理或外部播放器。",
    "- 知識型字幕在 OpenAI API 不可用時，會自動嘗試這台電腦已登入的 Codex／ChatGPT；App 不讀取或複製登入 token。",
    "- Codex 備援只送出低解析故事板與故事背景，採唯讀暫存工作；語音辨識與字幕翻譯仍需各自可用的 API。",
    "- 故事／劇本／特色說明等欄位可用麥克風輸入，預設繁體中文並可切換英文；短錄音辨識後不保存。",
    "- AI 測試會先實際檢查 API；失敗時再確認 Codex／ChatGPT 登入備援。API project 額度和 Codex 使用量仍是不同資源。",
    "- 設定頁可指定全域或依副檔名的外部播放器（系統預設／VLC／WMP／MPC-HC／自訂 EXE）。",
    "- 網格影片中央縮圖左鍵會直接開啟唯讀意圖原檔；在中央縮圖按右鍵才顯示 proxy／原檔選項；底部不再重複顯示外部播放按鈕。",
    "- 網格放大預覽使用正片 16:9 輸出畫布；橫式素材置中補黑，直式素材中央等比並以同來源放大模糊填滿，接近實際成片構圖。",
    "- 若明確選擇原檔，來源保護仍取決於外部播放器行為。",
    "- 素材原音預設 80%、新配樂預設 35%；兩者及每段 automation 可在 0%–200% 調整。",
    "- 補充素材須逐筆決定安插位置；待決定素材不會進入串連輸出。",
    "- 直式手機素材會保持中央原比例，左右以同來源放大模糊填滿。",
    "- 可依順序加入多首唯讀 MP3，或保存多個 YouTube 來源參考；YouTube 參考必須再指定自有、已授權或由 Audio Library 正式下載的 MP3，App 不會任意下載影片。",
    "- 配樂依清單可連續排列；串連輸出可獨立勾選片頭／正片。只選片頭時會在『正片即將開始』提示頁前平滑淡出，只選正片時會在提示頁結束後開始。",
    "- 可用 AI 建立語音／畫面字幕草稿，逐項同步預覽、修改、確認或排除；只有已確認字幕可匯出 UTF-8 SRT。",
    "- 字幕工作台可複選片頭／正片範圍；兩者使用各自的時間基準，舊專案字幕預設歸入正片。",
    "- 片頭／正片片段秒數、IN／OUT、順序、插入與疊化更動時，字幕會依素材來源時間逐筆同步；字幕頁也可強制把所選範圍改回待確認，再逐筆核對畫面與頭尾。",
    "- 字幕沒有單筆覆寫時，中文預設每行 12 字，英文或中英混合預設每行 20 字；每一筆可在行寬視窗用上下鍵或直接輸入 6–60 並立即保存。預覽與嵌入 MP4 共用 480p 樣式、換行及精確位置規則。",
    "- 每支影片在網格與放大預覽都有預設勾選的『偵測無聲時自動配樂』；轉出前實測該片段 IN／OUT，照片不分析，真正無聲時使用配樂頁第一首。",
    "- 字幕逐筆檢查只建立該 cue 對應的短區段 H.264 proxy；強制校對會依現行主軸重新對位，再逐筆詢問畫面一致或進入文字／時間修改。",
    "- 選擇片頭字幕後，AI 完成會自動建立可取消、有進度顯示的 480P 審核代理；有效 cache 會直接重用，不會拿代理當正式輸出來源。",
    "- 片頭字幕會隨代理播放時間動態顯示；可即時修改文字、垂直位置、字級、顏色、陰影與外框，格式會保留為下次預設。字幕頁以 480P 為字級基準，實際 360P／720P／4K 輸出會等比例換算。",
    "- 串連輸出可將已確認繁中字幕嵌入 MP4，或翻譯為英文／簡中／日文／韓文；最多選兩種，並分別設定位置、字級及自動換行。",
    "- 已嵌入 MP4 畫面的字幕不能直接替換舊字；修改字幕時須從無字幕乾淨影片或唯讀來源產生新版本，舊 MP4 不覆寫。SRT 則可直接修改後重新匯出。",
    "- 翻譯先使用 OpenAI API 的全新無狀態請求；失敗才用另行設定並以 Windows 安全儲存加密的 Google Cloud Translation API Key。ChatGPT／Codex 登入與 API 額度分開。",
    "- 每支影片卡有『刪除／排除部分片段』入口；只改專案時間線，不刪除來源、proxy 或 metadata。",
    "- Intro 沒有 3 分鐘硬上限；超過 3 分鐘只顯示紅色警示。最多 50 段；每段 3–22 秒是橘色建議，非人工拖曳上限。",
    "- 手動加入 Intro 影片、照片或局部放大時，不會重算既有片段 IN／OUT，也不會自動增加片頭目標時間；容量不足會要求明確調整。",
    "- 按下「OK，開始產出」後才會寫入選定的新 MP4；取消時會先要求 FFmpeg 安全寫完 MPEG-4 結尾，已有足夠畫面便保留較短可播放檔，太早取消才清除 partial。",
    "- 完成或取消後保留的 MP4 可直接用 .mp4 播放器設定開啟。",
    "- 正片預覽完成後可經官方 YouTube OAuth 上傳到核對過的目標頻道，預設不公開；Google Chrome 優先、Microsoft Edge 第二。",
    "- YouTube 上傳會自動整合 AI 說明、英文摘要、章節時間與 hashtags；最後確認頁可播放成品、查看縮圖與完整文字，勾選人工檢查後才會送出。",
    "- 平台設定會顯示 YouTube 授權狀態、頻道名稱與 ID；密碼只在 Google 官方頁輸入，App 不收集或保存平台密碼。",
    "- 每次成功輸出的正片、Intro 或取消後有效短片都會加入『預覽檔案庫』，重開 App 後仍可播放、找出或投稿。",
    "- 升級前已轉出的 MP4 可在預覽檔案庫按『加入以前的 MP4』登記；從清單移除紀錄不會刪除磁碟影片。",
    "- 正片預設可把已確認 Intro 自動接在 Main 前方；輸出前可取消勾選而只產出正片。",
    "- 勾選 Intro＋Main 串接時會強制確認 3–7 秒的正片開始提示頁；可輸入最多四行文字、為每行選中英文字型、調整字級／間距／半透明暗色遮罩，並選柔和疊化、淡至黑或直接切換。設定會沿用到下次開啟。",
    "- 正片開始提示頁可挑選正片開場或任一已確認片頭片段；輸出時重讀唯讀原始素材，不使用 proxy 當背景來源。",
    "- 完整正片完成後預設倒數 60 秒開啟 YouTube 最後確認頁；可取消或事先取消勾選，MP4 仍保留，且不會跳過人工確認。",
    "- 成功後電源動作預設關閉；可另行選擇轉檔成功或官方 YouTube API 上傳成功後，倒數 60 秒自動關機、休眠或睡眠。失敗、取消、暫停、未完成縮圖及瀏覽器拖放都不會觸發；倒數期間可取消。",
    "- YouTube 預設交接會開啟 Chrome 官方上傳頁、複製最新 MP4 路徑並在檔案總管選取；請自行拖入並確認發布。官方 API 保留為第二選項。",
    "- 正片預覽完成後也可交接到 BiliBili／TikTok 官方投稿頁；App 會複製路徑並選取 MP4，仍需在平台內確認後發布。",
    "- 關閉 App 時會先顯示第二確認與短提示音；預設焦點在繼續剪輯，確認後才關閉。",
    "",
    "目前需求：本機 FFmpeg 與 ffprobe 必須可從 PATH 執行。",
    "本版不包含完整 Timeline、正式 Master 渲染或 HDR。YouTube 只上傳預覽成品庫中存在且經使用者確認的正片／片頭／Shorts／既有 MP4；需自行設定 Google Desktop OAuth client。BiliBili／TikTok 採官方頁面交接，不宣稱自動 API 發布。",
    "",
  ].join("\r\n"),
  "utf8",
);

process.stdout.write(`${outputPath}\n`);
