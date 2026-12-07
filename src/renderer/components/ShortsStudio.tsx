import { useEffect, useMemo, useRef, useState } from "react";
import { useProjectOperationLifetime } from "../project-operation-lifetime";
import type {
  AudioProtectionOptions,
  ConcatRenderEstimate,
  IntroSuggestion,
  OutputSelection,
  PreviewResolution,
  ProjectManifest,
  RenderClipSelection,
  ShortsFraming,
} from "../../shared/domain";
import { DEFAULT_AUDIO_PROTECTION_OPTIONS } from "../../shared/domain";
import { formatBytes, formatDuration } from "../format";
import { AudioProtectionSettings } from "./AudioProtectionSettings";
import { ShortsFramingEditor } from "./ShortsFramingEditor";
import { DEFAULT_SHORTS_FRAMING, isDefaultShortsFraming, normalizeShortsFraming } from "../../shared/shorts-framing";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Modal } from "../ui/Modal";
import { useConfirm } from "../ui/ConfirmProvider";
import { userErrorMessage } from "../user-error";

interface Props {
  project: ProjectManifest;
  onProjectUpdated(project: ProjectManifest): void;
  onClose(): void;
}

/** formatDuration shows an em dash for 0; a range start of 0 should read 0:00. */
const clock = (ms: number) => (ms > 0 ? formatDuration(ms) : "0:00");

/** Display size of a source after rotation; 16:9 when the probe has no dimensions. */
function sourceSize(asset: ProjectManifest["sources"][number] | undefined) {
  const info = asset?.mediaInfo;
  const width = info?.displayWidth ?? info?.width;
  const height = info?.displayHeight ?? info?.height;
  return width && height ? { width, height } : { width: 1920, height: 1080 };
}

export function ShortsStudio({ project, onClose }: Props) {
  const confirm = useConfirm();
  const captureOperation = useProjectOperationLifetime(project.id);
  const [segments, setSegments] = useState<IntroSuggestion[]>(() => structuredClone(project.introSegments));
  const [limit, setLimit] = useState<60 | 180>(60);
  const [includeBgm, setIncludeBgm] = useState(true);
  const [resolution, setResolution] = useState<PreviewResolution>("1080P");
  const [lowMemorySegmented, setLowMemorySegmented] = useState(true);
  const [audioProtection, setAudioProtection] = useState<AudioProtectionOptions>(() => ({
    ...DEFAULT_AUDIO_PROTECTION_OPTIONS,
  }));
  const [busy, setBusy] = useState(false);
  const [preparing, setPreparing] = useState(true);
  const [checkingEstimate, setCheckingEstimate] = useState(false);
  const checking = preparing || checkingEstimate;
  const outputRequest = useRef(0);
  const [error, setError] = useState<string>();
  const [output, setOutput] = useState<OutputSelection>();
  const [estimate, setEstimate] = useState<ConcatRenderEstimate>();
  const [result, setResult] = useState<{ jobId: string; outputPath: string; sizeBytes: number }>();
  const [framings, setFramings] = useState<Record<string, ShortsFraming>>({});
  const [editingId, setEditingId] = useState<string>();
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const assets = useMemo(() => new Map(project.sources.map((asset) => [asset.id, asset])), [project.sources]);
  const durationMs = Math.max(
    0,
    segments.reduce((sum, item) => sum + item.outMs - item.inMs, 0) - Math.max(0, segments.length - 1) * 300,
  );

  /** Framing only changes how a clip is placed in the frame, not its length, so estimates ignore it. */
  const clipSelections = (withFraming: boolean): RenderClipSelection[] =>
    segments.map((item) => {
      const shortsFraming = withFraming ? normalizeShortsFraming(framings[item.id]) : undefined;
      return {
        assetId: item.assetId,
        inMs: item.inMs,
        outMs: item.outMs,
        introSegmentId: item.id,
        ...(shortsFraming ? { shortsFraming } : {}),
      };
    });

  const prepareOutput = async () => {
    const revision = ++outputRequest.current;
    setPreparing(true);
    setOutput(undefined);
    setEstimate(undefined);
    setError(undefined);
    try {
      const next = await window.sourceApp.prepareConcatOutput(`SceneryWalker_Shorts_${limit}s.mp4`);
      if (revision === outputRequest.current) setOutput(next);
    } catch (reason) {
      if (revision === outputRequest.current) setError(userErrorMessage(reason));
    } finally {
      if (revision === outputRequest.current) setPreparing(false);
    }
  };

  useEffect(() => {
    void prepareOutput();
    return () => {
      outputRequest.current += 1;
    };
  }, [limit]);

  useEffect(() => {
    void window.sourceApp
      .getUserPreferences()
      .then((preferences) => {
        setAudioProtection({
          ...DEFAULT_AUDIO_PROTECTION_OPTIONS,
          ...(preferences.renderDefaults.audioProtection ?? {}),
        });
      })
      .catch((reason: unknown) => setError(userErrorMessage(reason)));
  }, []);

  const updateAudioProtection = (next: AudioProtectionOptions) => {
    setAudioProtection(next);
    void window.sourceApp
      .updateUserPreferences({ renderDefaults: { audioProtection: next } })
      .catch((reason: unknown) => setError(userErrorMessage(reason)));
  };

  useEffect(() => {
    if (!output || !window.sourceApp.estimateConcatRender || durationMs <= 0) {
      setEstimate(undefined);
      setCheckingEstimate(false);
      return;
    }
    let active = true;
    setCheckingEstimate(true);
    void window.sourceApp
      .estimateConcatRender({
        outputToken: output.token,
        expectedDurationMs: durationMs,
        resolution,
        videoCodec: "H265_QSV",
        lowMemorySegmented,
        orderedAssetIds: segments.map((item) => item.assetId),
        clipSelections: clipSelections(false),
        transitionSeconds: 0.3,
      })
      .then((value) => {
        if (active) {
          setEstimate(value);
          setError(value.canRender ? undefined : value.warning);
        }
      })
      .catch((reason: unknown) => {
        if (active) setError(userErrorMessage(reason));
      })
      .finally(() => {
        if (active) setCheckingEstimate(false);
      });
    return () => {
      active = false;
    };
  }, [durationMs, lowMemorySegmented, output?.token, resolution, segments]);

  const move = (index: number, delta: number) => {
    const next = [...segments];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setSegments(next);
  };

  const start = async () => {
    if (!output || busy || checking) return;
    const isCurrent = captureOperation();
    setBusy(true);
    setError(undefined);
    setResult(undefined);
    try {
      if (window.sourceApp.estimateConcatRender) {
        const latest = await window.sourceApp.estimateConcatRender({
          outputToken: output.token,
          expectedDurationMs: durationMs,
          resolution,
          videoCodec: "H265_QSV",
          lowMemorySegmented,
          orderedAssetIds: segments.map((item) => item.assetId),
          clipSelections: clipSelections(false),
          transitionSeconds: 0.3,
        });
        if (!isCurrent()) return;
        setEstimate(latest);
        if (!latest.canRender) {
          setError(latest.warning);
          return;
        }
        const selectedWarnings = lowMemorySegmented
          ? latest.modeEstimates?.lowMemory.warnings
          : latest.modeEstimates?.normal.warnings;
        if (
          selectedWarnings?.length &&
          !(await confirm({
            title: "轉檔前提醒",
            message: selectedWarnings.join("\n"),
            confirmLabel: "繼續轉檔",
            cancelLabel: "先返回",
          }))
        )
          return;
      }
      if (!isCurrent()) return;
      const completed = await window.sourceApp.startConcatRender({
        outputToken: output.token,
        orderedAssetIds: segments.map((item) => item.assetId),
        clipSelections: clipSelections(true),
        transitionSeconds: 0.3,
        resolution,
        videoCodec: "H265_QSV",
        lowMemorySegmented,
        resourceWarningAcknowledged: true,
        purpose: "SHORTS",
        shortsSource: "INTRO",
        shortsPortrait: true,
        shortsMaxDurationSec: limit,
        prependIntro: false,
        includeBgm,
        audioProtection,
        estimatedDurationMs: durationMs,
        subtitleBurnIn: { enabled: false, tracks: [] },
      });
      if (!isCurrent()) return;
      setResult(completed);
      void prepareOutput();
    } catch (reason) {
      if (!isCurrent()) return;
      void prepareOutput();
      setError(userErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const fitToLimit = () => {
    const kept = [...segments];
    const total = (items: IntroSuggestion[]) =>
      items.reduce((sum, item) => sum + item.outMs - item.inMs, 0) - Math.max(0, items.length - 1) * 300;
    while (kept.length > 1 && total(kept) > limit * 1000) kept.pop();
    setSegments(kept);
  };

  /** Why the export button is unavailable; shown next to it so the reason is never off-screen. */
  const blockedReason = busy
    ? undefined
    : !segments.length
      ? "尚未選擇任何片段，請先到片頭頁確認片段。"
      : durationMs > limit * 1000
        ? `目前選定 ${formatDuration(durationMs)}，超過 ${limit} 秒上限 ${formatDuration(durationMs - limit * 1000)}。請排除片段，或改選 180 秒。`
        : estimate?.canRender === false
          ? (estimate.warning ?? "資源檢查未通過，無法輸出。")
          : !output && !checking
            ? "尚未取得輸出位置，請稍後再試。"
            : undefined;

  const toggleFraming = (segment: IntroSuggestion) => {
    const next = editingId === segment.id ? undefined : segment.id;
    setEditingId(next);
    if (!next || thumbnails[segment.id] || !window.sourceApp.ensureIntroThumbnail) return;
    void window.sourceApp
      .ensureIntroThumbnail(segment.assetId, segment.inMs, segment.outMs)
      .then((thumbnail) => setThumbnails((current) => ({ ...current, [segment.id]: thumbnail.url })))
      .catch(() => undefined);
  };

  const startLabel = busy
    ? "輸出中…"
    : checking
      ? "正在檢查資源…"
      : `輸出 Shorts ${resolution === "1440P" ? "1440×2560" : "1080×1920"}`;
  return (
    <Modal
      size="medium"
      className="shorts-frame"
      ariaLabel="製作 Shorts"
      title="製作 Shorts"
      subtitle="只複製目前已確認片頭片段的選擇與順序，不改動原本片頭。直式輸出保留比例，橫式素材使用同源模糊背景。"
      onClose={onClose}
      onEscape={onClose}
      busy={busy}
      footer={
        <>
          {blockedReason ? (
            <p className="ui-modal__footer-note shorts-blocked-reason" role="status">
              無法輸出：{blockedReason}
              {durationMs > limit * 1000 && segments.length > 1 && (
                <>
                  {" "}
                  <button type="button" className="btn btn--secondary btn--sm" onClick={fitToLimit}>
                    自動排除最後片段至上限內
                  </button>
                </>
              )}
            </p>
          ) : (
            <p className="ui-modal__footer-note">
              用途：Shorts。成品會列入共用輸出歷史；不會自動上傳，也不會改動來源檔。
            </p>
          )}
          <button className="btn btn--secondary btn--md" type="button" onClick={onClose}>
            完成
          </button>
          <button
            className="btn btn--primary btn--md"
            type="button"
            aria-busy={busy || checking}
            disabled={
              busy ||
              checking ||
              !segments.length ||
              durationMs > limit * 1000 ||
              !output ||
              estimate?.canRender === false
            }
            onClick={() => void start()}
          >
            {startLabel}
          </button>
        </>
      }
    >
      <div className="shorts-body">
        <div className="shorts-options">
          <label className="shorts-limit">
            <span>長度上限</span>
            <select disabled={busy} value={limit} onChange={(e) => setLimit(Number(e.target.value) as 60 | 180)}>
              <option value={60}>60 秒（專案預設）</option>
              <option value={180}>180 秒（明確選擇）</option>
            </select>
          </label>
          <fieldset className="render-choice-group compact-render-choice" aria-label="Shorts 輸出解析度">
            <legend>輸出解析度</legend>
            {(["1080P", "1440P"] as const).map((value) => (
              <button
                key={value}
                type="button"
                className={`btn btn--secondary btn--md${resolution === value ? " is-selected" : ""}`}
                disabled={busy}
                aria-pressed={resolution === value}
                onClick={() => setResolution(value)}
              >
                {value === "1440P" ? "1440p（2K）· 1440×2560" : "1080p · 1080×1920"}
              </button>
            ))}
          </fieldset>
          <fieldset className="render-choice-group compact-render-choice" aria-label="Shorts 轉檔模式">
            <legend>轉檔模式</legend>
            <button
              type="button"
              className={`btn btn--secondary btn--md${lowMemorySegmented ? " is-selected" : ""}`}
              disabled={busy}
              aria-pressed={lowMemorySegmented}
              onClick={() => setLowMemorySegmented(true)}
            >
              低記憶體分段（預設）
            </button>
            <button
              type="button"
              className={`btn btn--secondary btn--md${!lowMemorySegmented ? " is-selected" : ""}`}
              disabled={busy}
              aria-pressed={!lowMemorySegmented}
              onClick={() => setLowMemorySegmented(false)}
            >
              一般模式
            </button>
          </fieldset>
          <div className="shorts-bgm-row">
            <label>
              <input
                type="checkbox"
                disabled={busy}
                checked={includeBgm}
                onChange={(e) => setIncludeBgm(e.target.checked)}
              />
              <span>套用目前配樂／音量設定</span>
            </label>
            <span className={durationMs > limit * 1000 ? "inline-warning" : "inline-notice"}>
              目前選定 {formatDuration(durationMs)}／{limit} 秒
            </span>
          </div>
        </div>
        <AudioProtectionSettings compact value={audioProtection} disabled={busy} onChange={updateAudioProtection} />
        {segments.length ? (
          <div className="shorts-segment-list">
            {segments.map((segment, index) => {
              const asset = assets.get(segment.assetId);
              return (
                <article key={segment.id}>
                  <span className="shorts-segment-index">{index + 1}</span>
                  <div className="shorts-segment-main">
                    <strong title={asset?.fileName ?? segment.fileName}>{asset?.fileName ?? segment.fileName}</strong>
                    <span>
                      長度 {formatDuration(segment.outMs - segment.inMs)}
                      <i aria-hidden="true"> · </i>
                      範圍 {clock(segment.inMs)}–{clock(segment.outMs)}
                    </span>
                  </div>
                  <div className="shorts-segment-actions">
                    <button
                      type="button"
                      className={`btn btn--secondary btn--sm${editingId === segment.id ? " is-selected" : ""}`}
                      aria-expanded={editingId === segment.id}
                      disabled={busy}
                      onClick={() => toggleFraming(segment)}
                    >
                      {isDefaultShortsFraming(framings[segment.id]) ? "調整畫面" : "畫面已調整"}
                    </button>
                    <button
                      type="button"
                      className="btn btn--quiet btn--icon btn--sm"
                      aria-label="上移"
                      title="上移"
                      onClick={() => move(index, -1)}
                      disabled={busy || index === 0}
                    >
                      <ArrowUp size={16} strokeWidth={1.5} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn btn--quiet btn--icon btn--sm"
                      aria-label="下移"
                      title="下移"
                      onClick={() => move(index, 1)}
                      disabled={busy || index === segments.length - 1}
                    >
                      <ArrowDown size={16} strokeWidth={1.5} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn btn--danger btn--sm"
                      disabled={busy}
                      onClick={() => {
                        setSegments((current) => current.filter((item) => item.id !== segment.id));
                        setEditingId((current) => (current === segment.id ? undefined : current));
                      }}
                    >
                      排除
                    </button>
                  </div>
                  {editingId === segment.id && (
                    <ShortsFramingEditor
                      fileName={asset?.fileName ?? segment.fileName}
                      thumbnailUrl={thumbnails[segment.id]}
                      source={sourceSize(asset)}
                      value={framings[segment.id] ?? DEFAULT_SHORTS_FRAMING}
                      disabled={busy}
                      onChange={(next) => setFramings((current) => ({ ...current, [segment.id]: next }))}
                    />
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="empty-state">
            <h3>尚無已確認片頭片段</h3>
            <p>請先到片頭頁確認片段。</p>
          </div>
        )}
        {estimate && (
          <section className={`render-preflight ${estimate.canRender ? "" : "is-blocked"}`}>
            <header>
              <div>
                <h3>Shorts 轉檔前預估</h3>
              </div>
            </header>
            <dl>
              <div>
                <dt>預估大小</dt>
                <dd>約 {formatBytes(estimate.estimatedOutputBytes)}</dd>
              </div>
              <div>
                <dt>預估時間</dt>
                <dd>約 {formatDuration(estimate.estimatedRenderTimeMs)}</dd>
              </div>
              <div>
                <dt>磁碟剩餘</dt>
                <dd>{formatBytes(estimate.currentFreeBytes)}</dd>
              </div>
              <div>
                <dt>完成後預估</dt>
                <dd>{formatBytes(estimate.estimatedFreeAfterBytes)}</dd>
              </div>
            </dl>
            <div className="render-mode-comparison" role="table" aria-label="Shorts 兩種轉檔模式資源比較">
              {(
                [
                  ["lowMemory", "低記憶體分段"],
                  ["normal", "一般轉檔"],
                ] as const
              ).map(([key, label]) => {
                const mode = estimate.modeEstimates[key];
                const selected = mode.lowMemorySegmented === lowMemorySegmented;
                return (
                  <article
                    key={key}
                    className={`render-mode-estimate is-${mode.warningLevel.toLowerCase()} ${selected ? "is-selected" : ""}`}
                  >
                    <header>
                      <strong>{label}</strong>
                      {selected && <span>目前選擇</span>}
                    </header>
                    <dl>
                      <div>
                        <dt>SSD 工作空間</dt>
                        <dd>約 {formatBytes(mode.estimatedTemporaryBytes)}</dd>
                      </div>
                      <div>
                        <dt>RAM 峰值</dt>
                        <dd>約 {formatBytes(mode.estimatedPeakRamBytes)}</dd>
                      </div>
                      <div>
                        <dt>處理時間</dt>
                        <dd>約 {formatDuration(mode.estimatedRenderTimeMs)}</dd>
                      </div>
                      <div>
                        <dt>處理差異</dt>
                        <dd>{key === "lowMemory" ? "較省 RAM／較慢" : "較快／較吃 RAM"}</dd>
                      </div>
                    </dl>
                  </article>
                );
              })}
            </div>
            {estimate.warning && <p className="render-preflight-warning">⚠ {estimate.warning}</p>}
            <small>預設使用 H.265 Intel QSV GPU；開始前會再次檢查並保留至少 1 GB。</small>
          </section>
        )}
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        {result && (
          <div className="concat-complete">
            <h3>Shorts 預覽已完成</h3>
            <p>{result.outputPath}</p>
            <div className="shorts-result-actions">
              <button
                type="button"
                className="btn btn--secondary btn--md"
                onClick={() => void window.sourceApp.playConcatOutput(result.jobId)}
              >
                ▶ 播放
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--md"
                onClick={() => void window.sourceApp.revealConcatOutput(result.jobId)}
              >
                在檔案總管顯示
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
