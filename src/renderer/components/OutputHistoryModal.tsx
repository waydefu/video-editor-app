import { useState } from "react";
import type { BrowserUploadPlatform, PreviewOutputRecord } from "../../shared/domain";
import { formatBytes, formatDate, formatDuration } from "../format";
import { YoutubeUploadModal } from "./YoutubeUploadModal";
import { OutputRecordActions, useOutputLibrary } from "./OutputLibrary";
import { RenderDiagnosticLogPanel } from "./RenderDiagnosticLogPanel";
import { SafeDefaultButton } from "./SafeDefaultButton";
import { userErrorMessage } from "../user-error";
import {
  IconCircleAlert,
  IconCircleCheck,
  IconClapperboard,
  IconFilm,
  IconPlus,
  IconRefresh,
  IconTrash,
  IconWarning,
} from "../ui/icons";
import { WorkspacePage } from "../workspace/WorkspacePage";
import { YoutubeSettingsModal } from "./YoutubeSettingsModal";

interface Props {
  /** Defaults to opening the platform settings as a dialog over this page. */
  onOpenYoutubeSettings?(): void;
}

type OutputFilter = "ALL" | "MAIN" | "INTRO" | "SHORTS";
const FILTERS: { id: OutputFilter; label: string }[] = [
  { id: "ALL", label: "全部" },
  { id: "MAIN", label: "正片" },
  { id: "INTRO", label: "片頭" },
  { id: "SHORTS", label: "Shorts" },
];
const matchesFilter = (output: PreviewOutputRecord, filter: OutputFilter) =>
  filter === "ALL" ||
  (filter === "INTRO"
    ? output.purpose === "INTRO"
    : filter === "SHORTS"
      ? output.purpose === "SHORTS"
      : output.purpose !== "INTRO" && output.purpose !== "SHORTS");

/** Neutral stand-in until outputs carry thumbnails: type icon on the surface colour, Shorts drawn portrait. */
function OutputThumb({ output, large = false }: { output: PreviewOutputRecord; large?: boolean }) {
  const portrait = output.purpose === "SHORTS" || output.aspectRatio === "PORTRAIT_9_16";
  const Icon = output.purpose === "INTRO" ? IconClapperboard : IconFilm;
  return (
    <div className={`output-thumb${large ? " is-large" : ""}${output.exists ? "" : " is-offline"}`}>
      <span className={`output-thumb__frame${portrait ? " is-portrait" : ""}`}>
        <Icon size={large ? 28 : 24} />
      </span>
      {output.durationMs !== undefined && (
        <span className="output-thumb__duration">{formatDuration(output.durationMs)}</span>
      )}
    </div>
  );
}

function identityLabel(output: PreviewOutputRecord): { text: string; tone: "ready" | "offline" } | undefined {
  if (output.identityState === "CHANGED") return { text: "⚠ 檔案已變更，需重新確認", tone: "offline" };
  if (output.identityState === "UNVERIFIED") return { text: "⚠ 需確認：舊紀錄沒有檔案身分資料", tone: "offline" };
  if (output.identityState === "VERIFIED" && output.exists) return { text: "✓ 已核對與登錄時相同", tone: "ready" };
  return undefined;
}

function purposeLabel(output: PreviewOutputRecord): string {
  if (output.purpose === "INTRO") return "片頭預覽";
  if (output.purpose === "CLIP") return "4K 時間段";
  if (output.purpose === "SHORTS") return "Shorts 直式預覽";
  if (output.purpose === "CONCAT")
    return output.includedIntroSegmentCount ? `片頭＋正片（${output.includedIntroSegmentCount} 段片頭）` : "正片預覽";
  return "手動加入的既有 MP4";
}

export function OutputHistoryModal({ onOpenYoutubeSettings }: Props) {
  const { outputs, loading, error, refresh, setOutputs, setError } = useOutputLibrary();
  const [busyId, setBusyId] = useState<string>();
  const [confirmRemoveId, setConfirmRemoveId] = useState<string>();
  const [confirmIdentityId, setConfirmIdentityId] = useState<string>();
  const [youtubeOutput, setYoutubeOutput] = useState<PreviewOutputRecord>();
  const [notice, setNotice] = useState<string>();
  const [importing, setImporting] = useState(false);
  const [filter, setFilter] = useState<OutputFilter>("ALL");
  const [selectedId, setSelectedId] = useState<string>();
  const [showSettings, setShowSettings] = useState(false);
  const visible = outputs.filter((item) => matchesFilter(item, filter));
  const selected = visible.find((item) => item.jobId === selectedId) ?? visible[0];
  const select = (jobId: string) => {
    setSelectedId(jobId);
    setConfirmIdentityId(undefined);
    setConfirmRemoveId(undefined);
  };
  const addExisting = async () => {
    setImporting(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await window.sourceApp.chooseExistingPreviewOutputs();
      setOutputs(result.history.outputs);
      if (!result.cancelled)
        setNotice(
          `已加入 ${result.addedCount} 個既有 MP4${result.duplicateCount ? `，略過 ${result.duplicateCount} 個重複紀錄` : ""}。`,
        );
      if (result.errors.length) setError(result.errors.join("\n"));
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setImporting(false);
    }
  };

  const handoff = async (output: PreviewOutputRecord, platform: BrowserUploadPlatform) => {
    setBusyId(output.jobId);
    setError(undefined);
    setNotice(undefined);
    try {
      setNotice((await window.sourceApp.openPlatformUpload(output.jobId, platform)).message);
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setBusyId(undefined);
    }
  };

  const youtubeChromeHandoff = async (output: PreviewOutputRecord) => {
    if (!window.sourceApp.prepareYoutubeChromeHandoff) {
      setError("請重新啟動新版 App 後再使用 Chrome 拖放交接。");
      return;
    }
    setBusyId(output.jobId);
    setError(undefined);
    setNotice(undefined);
    try {
      setNotice((await window.sourceApp.prepareYoutubeChromeHandoff(output.jobId)).message);
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setBusyId(undefined);
    }
  };

  const removeRecord = async (jobId: string) => {
    setBusyId(jobId);
    setError(undefined);
    try {
      setOutputs((await window.sourceApp.removePreviewOutputRecord(jobId)).outputs);
      setNotice("已從歷史清單移除紀錄；磁碟上的 MP4 沒有刪除或修改。");
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setBusyId(undefined);
      setConfirmRemoveId(undefined);
    }
  };

  const confirmIdentity = async (jobId: string) => {
    setBusyId(jobId);
    setError(undefined);
    setNotice(undefined);
    try {
      const updated = await window.sourceApp.confirmPreviewOutputIdentity(jobId);
      setOutputs(outputs.map((item) => (item.jobId === updated.jobId ? updated : item)));
      setNotice("已確認此檔案為這筆成品；現在可以使用上傳與投稿功能。");
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setBusyId(undefined);
      setConfirmIdentityId(undefined);
    }
  };

  const identity = selected ? identityLabel(selected) : undefined;
  const canPublish = selected ? selected.purpose !== "INTRO" && selected.purpose !== "CLIP" : false;
  // Upload buttons only appear for fully verified files; the main process enforces the same rule.
  const uploadReady = selected?.identityState === "VERIFIED";
  const needsConfirm = (item: PreviewOutputRecord) =>
    item.identityState === "UNVERIFIED" || item.identityState === "CHANGED";

  const panel = selected && (
    <>
      <OutputThumb output={selected} large />
      <div className="output-detail__name">
        <strong title={selected.fileName}>{selected.fileName}</strong>
        <div className="output-chips">
          <span className="output-chip">{purposeLabel(selected)}</span>
          <span className={`output-chip ${selected.exists ? "is-ok" : "is-bad"}`}>
            {selected.exists ? "檔案可用" : "找不到檔案"}
          </span>
        </div>
      </div>
      {identity && (
        <p className={`output-identity ${identity.tone === "ready" ? "is-ok" : "is-warn"}`}>{identity.text}</p>
      )}
      {selected.identityState === "CHANGED" && (
        <p className="ws-note">
          此檔案的大小、修改時間或內容與登錄時不同，可能已被替換；紀錄中的專案與時長不再代表此檔。已停用上傳與投稿。若確認目前這個檔案就是此成品，請按「確認此檔案」。
        </p>
      )}
      {selected.identityState === "UNVERIFIED" && (
        <p className="ws-note">
          此紀錄由舊版 App
          建立，尚未核對檔案身分。可播放與找出檔案，但已停用上傳與投稿；按「確認此檔案」即可核對並保留原有紀錄資料。
        </p>
      )}
      {needsConfirm(selected) &&
        selected.exists &&
        (confirmIdentityId === selected.jobId ? (
          <div className="history-remove-confirm" role="alert">
            <span>
              {selected.identityState === "CHANGED"
                ? "確認後，代表你接受目前這個檔案就是此筆成品；專案、片長等原紀錄欄位會保留，並允許上傳。"
                : "確認後，代表你核對過目前這個檔案就是此筆成品；原紀錄欄位會保留，並允許上傳。"}
            </span>
            <SafeDefaultButton
              className="btn btn--secondary btn--md"
              type="button"
              onClick={() => setConfirmIdentityId(undefined)}
            >
              取消
            </SafeDefaultButton>
            <button
              className="btn btn--primary btn--md"
              type="button"
              disabled={busyId === selected.jobId}
              onClick={() => void confirmIdentity(selected.jobId)}
            >
              確認此檔案
            </button>
          </div>
        ) : (
          <button
            className="btn btn--secondary btn--md"
            type="button"
            disabled={busyId !== undefined}
            onClick={() => setConfirmIdentityId(selected.jobId)}
          >
            確認此檔案
          </button>
        ))}
      <h2 className="output-detail__heading">詳細資料</h2>
      <dl className="output-detail__facts">
        <dt>建立時間</dt>
        <dd>{formatDate(selected.createdAt)}</dd>
        <dt>片長</dt>
        <dd>{formatDuration(selected.durationMs)}</dd>
        <dt>解析度</dt>
        <dd>{selected.resolution ?? "原檔規格"}</dd>
        <dt>大小</dt>
        <dd>{formatBytes(selected.sizeBytes)}</dd>
        <dt>來源</dt>
        <dd>
          {selected.origin === "APP_RENDERED" ? "本 App 輸出" : "使用者手動加入"}
          {selected.cancelled ? " · 取消後有效短片" : ""}
        </dd>
        <dt>專案</dt>
        <dd>{selected.projectName ?? "未記錄"}</dd>
      </dl>
      <p className="output-detail__path" title={selected.outputPath}>
        {selected.outputPath}
      </p>
      <OutputRecordActions
        output={selected}
        showPublish={canPublish && uploadReady}
        onError={setError}
        onCopySuccess={() => setNotice("已複製完整檔案路徑。")}
        onYoutube={() => void youtubeChromeHandoff(selected)}
        onYoutubeApi={() => setYoutubeOutput(selected)}
        onPlatform={(platform) => handoff(selected, platform)}
      />
      {confirmRemoveId === selected.jobId ? (
        <div className="history-remove-confirm" role="alert">
          <span>只移除歷史紀錄，磁碟 MP4 不會刪除。</span>
          <button
            className="btn btn--secondary btn--md"
            type="button"
            autoFocus
            onClick={() => setConfirmRemoveId(undefined)}
          >
            取消
          </button>
          <button
            className="btn btn--danger btn--md"
            type="button"
            disabled={busyId === selected.jobId}
            onClick={() => void removeRecord(selected.jobId)}
          >
            確認移除紀錄
          </button>
        </div>
      ) : (
        <button
          className="btn btn--quiet btn--danger btn--md"
          type="button"
          onClick={() => setConfirmRemoveId(selected.jobId)}
        >
          <IconTrash /> 從清單移除紀錄
        </button>
      )}
    </>
  );

  return (
    <WorkspacePage
      className="outputs-page"
      title="成品庫"
      subtitle="自動保存 App 輸出的正片、片頭與 Shorts。加入只建立索引，不複製、不移動、不刪除影片。"
      aside={panel || undefined}
      asideLabel="成品詳細資料"
      asideDivider={{ id: "outputs", label: "調整成品清單與詳細資料的寬度" }}
      actions={
        <>
          <div className="output-filter" role="group" aria-label="成品類型">
            {FILTERS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                className={`btn btn--sm ${filter === id ? "btn--secondary is-active" : "btn--quiet"}`}
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
              >
                {label}
                {id === "ALL" ? ` ${outputs.length}` : ""}
              </button>
            ))}
          </div>
          <button
            className="btn btn--secondary btn--md"
            type="button"
            disabled={loading || importing}
            aria-busy={importing}
            onClick={() => void addExisting()}
          >
            <IconPlus /> {importing ? "正在加入 MP4…" : "加入以前的 MP4…"}
          </button>
          <button
            className="btn btn--quiet btn--md"
            type="button"
            disabled={loading || importing}
            onClick={() => void refresh()}
          >
            <IconRefresh /> 重新檢查檔案
          </button>
        </>
      }
    >
      {notice && (
        <p className="inline-notice" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <div className="output-grid-panel" aria-busy={loading || importing}>
        {loading && !outputs.length ? (
          <div className="loading-shell" role="status">
            <span className="spinner" />
            <p>正在讀取預覽成品紀錄…</p>
            <p className="ws-note">
              歷史頁只保存檔案位置與基本資料；移除紀錄不會刪除 MP4。片頭單獨預覽不提供正片上傳按鈕。
            </p>
          </div>
        ) : visible.length ? (
          <div className="output-grid">
            {visible.map((output) => (
              <article
                key={output.jobId}
                className={`output-card${output.exists ? "" : " is-offline"}${output.jobId === selected?.jobId ? " is-selected" : ""}`}
                onClick={() => select(output.jobId)}
              >
                <OutputThumb output={output} />
                <span className="output-card__tag">{purposeLabel(output)}</span>
                <h3>
                  <button
                    type="button"
                    title={output.fileName}
                    aria-pressed={output.jobId === selected?.jobId}
                    onClick={() => select(output.jobId)}
                  >
                    {output.fileName}
                  </button>
                </h3>
                <p className="output-card__meta">
                  {output.resolution ?? "原檔規格"} · {formatBytes(output.sizeBytes)} · {formatDate(output.createdAt)}
                </p>
                <div className="output-chips">
                  {output.exists ? (
                    <span className="output-chip is-ok">
                      <IconCircleCheck size={12} /> 檔案可用
                    </span>
                  ) : (
                    <span className="output-chip is-bad">
                      <IconCircleAlert size={12} /> 找不到檔案
                    </span>
                  )}
                  {needsConfirm(output) && (
                    <span className="output-chip is-warn">
                      <IconWarning size={12} /> 需確認
                    </span>
                  )}
                </div>
              </article>
            ))}
          </div>
        ) : outputs.length ? (
          <div className="empty-state">
            <h2>這個類型目前沒有成品</h2>
            <p>切換上方的類型篩選，或回到「全部」。</p>
          </div>
        ) : error ? (
          <div className="empty-state">
            <h2>無法讀取預覽成品紀錄</h2>
            <p>請重新檢查檔案，或確認磁碟與資料存取權限。</p>
          </div>
        ) : (
          <div className="empty-state">
            <h2>尚無預覽成品紀錄</h2>
            <p>下一次輸出會自動出現在這裡；也可按「加入以前的 MP4」找回舊檔。</p>
          </div>
        )}
      </div>
      <RenderDiagnosticLogPanel />
      {youtubeOutput && (
        <YoutubeUploadModal
          renderResult={youtubeOutput}
          loadCurrentPublishAssets={false}
          onOpenSettings={onOpenYoutubeSettings ?? (() => setShowSettings(true))}
          onClose={() => setYoutubeOutput(undefined)}
        />
      )}
      {showSettings && <YoutubeSettingsModal onClose={() => setShowSettings(false)} />}
    </WorkspacePage>
  );
}
