import { useEffect, useMemo, useRef, useState } from "react";
import { useProjectOperationLifetime } from "../project-operation-lifetime";
import type {
  AudioProtectionOptions,
  ConcatRenderEstimate,
  IntroSuggestion,
  OutputSelection,
  PreviewResolution,
  ProjectManifest,
  RenderVideoCodec,
  ShortsFraming,
  SourceAsset,
} from "../../shared/domain";
import { DEFAULT_AUDIO_PROTECTION_OPTIONS, MAX_IMAGE_DURATION_MS, MIN_IMAGE_DURATION_MS } from "../../shared/domain";
import { buildRenderItems, outputBlocker } from "../../shared/render-request";
import { normalizeShortsFraming } from "../../shared/shorts-framing";
import { formatBytes, formatDuration } from "../format";
import { buildInsertionAudioPlan } from "../../shared/insertion-audio-plan";
import { AudioProtectionSettings } from "./AudioProtectionSettings";
import { ShortsCropFrame } from "./ShortsCropFrame";
import { PhotoSoundMissingNotice } from "./PhotoSoundPicker";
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

/** The first clip problem that the render would refuse, told before the button is pressed. */
function clipBlocker(
  project: ProjectManifest,
  segments: IntroSuggestion[],
  assets: ReadonlyMap<string, SourceAsset>,
): string | undefined {
  for (const segment of segments) {
    const asset = assets.get(segment.assetId);
    if (asset?.metadataState === "FAILED")
      return `「${asset.fileName}」無法讀取：${asset.metadataError ?? "請確認檔案還在原位置且格式受支援"}`;
    const durationMs = segment.outMs - segment.inMs;
    if (asset?.kind === "IMAGE" && (durationMs < MIN_IMAGE_DURATION_MS || durationMs > MAX_IMAGE_DURATION_MS))
      return `照片「${asset.fileName}」目前 ${(durationMs / 1000).toFixed(1)} 秒，須為 ${MIN_IMAGE_DURATION_MS / 1000}～${MAX_IMAGE_DURATION_MS / 1000} 秒。請到片頭頁調整，或在這裡排除`;
  }
  return outputBlocker({
    project,
    isMain: false,
    renderItems: buildRenderItems({
      assets: project.sources,
      effectiveIntroClips: segments,
      isIntro: true,
      isMain: false,
      mainClips: undefined,
      prependIntro: false,
    }),
    transitionSeconds: 0.3,
    generatesStartCard: false,
  });
}

export function ShortsStudio({ project, onProjectUpdated, onClose }: Props) {
  const confirm = useConfirm();
  const captureOperation = useProjectOperationLifetime(project.id);
  const [segments, setSegments] = useState<IntroSuggestion[]>(() => structuredClone(project.introSegments));
  const [framing, setFraming] = useState<ShortsFraming>(() => normalizeShortsFraming(project.shortsFraming));
  const cropRef = useRef<HTMLDivElement>(null);
  const [previewSegmentId, setPreviewSegmentId] = useState<string>();
  const [videoCodec, setVideoCodec] = useState<RenderVideoCodec>("H265_QSV");
  const bgmChoices = useMemo(
    () => project.bgmTracks.filter((track) => track.resolutionStatus !== "NEEDS_LOCAL_FILE" && track.sourcePath),
    [project.bgmTracks],
  );
  // Shorts ignore the BGM page's timeline placement: one chosen track plays as a single bed.
  const [bgmTrackId, setBgmTrackId] = useState<string>(() => bgmChoices[0]?.id ?? "");
  const [bgmVolume, setBgmVolume] = useState<number>(() => bgmChoices[0]?.volumePercent ?? 0);
  const chooseBgm = (id: string) => {
    setBgmTrackId(id);
    const track = bgmChoices.find((item) => item.id === id);
    if (track) setBgmVolume(track.volumePercent);
  };
  const shortsBgm = bgmChoices.some((track) => track.id === bgmTrackId)
    ? { trackId: bgmTrackId, volumePercent: Math.max(0, Math.min(300, Math.round(bgmVolume) || 0)) }
    : undefined;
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
  /** A failed action. Only the next start clears it: a new estimate must not hide why the last render failed. */
  const [actionError, setActionError] = useState<string>();
  const [framingError, setFramingError] = useState<string>();
  const [outputError, setOutputError] = useState<string>();
  const [estimateError, setEstimateError] = useState<string>();
  const [output, setOutput] = useState<OutputSelection>();
  const [estimate, setEstimate] = useState<ConcatRenderEstimate>();
  const [result, setResult] = useState<{ jobId: string; outputPath: string; sizeBytes: number }>();
  const assets = useMemo(() => new Map(project.sources.map((asset) => [asset.id, asset])), [project.sources]);
  const durationMs = Math.max(
    0,
    segments.reduce((sum, item) => sum + item.outMs - item.inMs, 0) - Math.max(0, segments.length - 1) * 300,
  );

  const prepareOutput = async () => {
    const revision = ++outputRequest.current;
    setPreparing(true);
    setOutput(undefined);
    setEstimate(undefined);
    setOutputError(undefined);
    try {
      const next = await window.sourceApp.prepareConcatOutput("SceneryWalker_Shorts.mp4");
      if (revision === outputRequest.current) setOutput(next);
    } catch (reason) {
      if (revision === outputRequest.current) setOutputError(userErrorMessage(reason));
    } finally {
      if (revision === outputRequest.current) setPreparing(false);
    }
  };

  useEffect(() => {
    void prepareOutput();
    return () => {
      outputRequest.current += 1;
    };
  }, []);

  const commitFraming = (next: ShortsFraming) => {
    const isCurrent = captureOperation();
    void window.sourceApp
      .setShortsFraming(next)
      .then((updated) => {
        if (!isCurrent()) return;
        setFramingError(undefined);
        onProjectUpdated(updated);
      })
      .catch((reason: unknown) => {
        if (isCurrent()) setFramingError(`畫面範圍沒有存到專案：${userErrorMessage(reason)}`);
      });
  };

  useEffect(() => {
    void window.sourceApp
      .getUserPreferences()
      .then((preferences) => {
        setAudioProtection({
          ...DEFAULT_AUDIO_PROTECTION_OPTIONS,
          ...(preferences.renderDefaults.audioProtection ?? {}),
        });
      })
      .catch((reason: unknown) => setActionError(userErrorMessage(reason)));
  }, []);

  const updateAudioProtection = (next: AudioProtectionOptions) => {
    setAudioProtection(next);
    void window.sourceApp
      .updateUserPreferences({ renderDefaults: { audioProtection: next } })
      .catch((reason: unknown) => setActionError(userErrorMessage(reason)));
  };

  useEffect(() => {
    setEstimateError(undefined);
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
        videoCodec,
        lowMemorySegmented,
        orderedAssetIds: segments.map((item) => item.assetId),
        clipSelections: segments.map((item) => ({
          assetId: item.assetId,
          inMs: item.inMs,
          outMs: item.outMs,
          introSegmentId: item.id,
        })),
        transitionSeconds: 0.3,
      })
      .then((value) => {
        if (active) setEstimate(value);
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setEstimate(undefined);
        setEstimateError(userErrorMessage(reason));
      })
      .finally(() => {
        if (active) setCheckingEstimate(false);
      });
    return () => {
      active = false;
    };
  }, [durationMs, lowMemorySegmented, output?.token, resolution, segments, videoCodec]);

  const encoder = estimate?.hardwareCapabilities?.encoders.find((item) => item.videoCodec === videoCodec);
  const encoderUnavailable = encoder?.available === false;
  // What these depend on can change while the dialog is open: a busy GPU, a full disk, a missing folder.
  const canCheckAgain = !output || encoderUnavailable || estimate?.canRender === false;
  const blockedReason =
    busy || checking
      ? undefined
      : !segments.length
        ? "沒有可輸出的片段，請先到片頭頁確認片段"
        : !output
          ? `無法取得輸出位置${outputError ? `：${outputError}` : ""}`
          : (clipBlocker(project, segments, assets) ??
            (encoderUnavailable
              ? `這台電腦目前不能用 ${videoCodec === "H265" ? "CPU" : "Intel GPU"} 輸出 H.265${encoder.failureReason ? `：${encoder.failureReason}` : ""}`
              : estimate?.canRender === false
                ? (estimate.warning ?? "資源檢查未通過")
                : undefined));
  const previewSegment = segments.find((item) => item.id === previewSegmentId) ?? segments[0];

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
    setActionError(undefined);
    setResult(undefined);
    try {
      if (window.sourceApp.estimateConcatRender) {
        const latest = await window.sourceApp.estimateConcatRender({
          outputToken: output.token,
          expectedDurationMs: durationMs,
          resolution,
          videoCodec,
          lowMemorySegmented,
          orderedAssetIds: segments.map((item) => item.assetId),
          clipSelections: segments.map((item) => ({
            assetId: item.assetId,
            inMs: item.inMs,
            outMs: item.outMs,
            introSegmentId: item.id,
          })),
          transitionSeconds: 0.3,
        });
        if (!isCurrent()) return;
        setEstimate(latest);
        if (!latest.canRender) return;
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
        clipSelections: segments.map((item) => ({
          assetId: item.assetId,
          inMs: item.inMs,
          outMs: item.outMs,
          introSegmentId: item.id,
        })),
        transitionSeconds: 0.3,
        resolution,
        videoCodec,
        lowMemorySegmented,
        resourceWarningAcknowledged: true,
        purpose: "SHORTS",
        shortsSource: "INTRO",
        shortsPortrait: true,
        shortsFraming: framing,
        prependIntro: false,
        includeBgm: Boolean(shortsBgm),
        ...(shortsBgm ? { shortsBgm } : {}),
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
      setActionError(userErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const shownError = actionError ?? framingError;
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
      subtitle="只複製目前已確認片頭片段的選擇與順序，不改動原本片頭。可保留完整畫面加模糊背景，或裁切成 9:16 滿版。"
      onClose={onClose}
      onEscape={onClose}
      busy={busy}
      footer={
        <>
          {shownError && (
            <p className="ui-modal__footer-note shorts-blocked-reason" role="alert">
              {shownError}
            </p>
          )}
          {blockedReason ? (
            <p className="ui-modal__footer-note shorts-blocked-reason" role="status">
              無法輸出：{blockedReason}
            </p>
          ) : (
            !shownError && (
              <p className="ui-modal__footer-note">
                用途：Shorts。成品會列入共用輸出歷史；不會自動上傳，也不會改動來源檔。
              </p>
            )
          )}
          {blockedReason && canCheckAgain && segments.length > 0 && (
            <button className="btn btn--secondary btn--md" type="button" onClick={() => void prepareOutput()}>
              重試
            </button>
          )}
          {blockedReason && encoderUnavailable && videoCodec !== "H265" && (
            <button className="btn btn--secondary btn--md" type="button" onClick={() => setVideoCodec("H265")}>
              改用 H.265 CPU（較慢）
            </button>
          )}
          <button className="btn btn--secondary btn--md" type="button" onClick={onClose}>
            完成
          </button>
          <button
            className="btn btn--primary btn--md"
            type="button"
            aria-busy={busy || checking}
            disabled={busy || checking || Boolean(blockedReason)}
            onClick={() => void start()}
          >
            {startLabel}
          </button>
        </>
      }
    >
      <div className="shorts-body">
        <div className="shorts-options">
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
          <fieldset className="render-choice-group compact-render-choice" aria-label="Shorts 編碼方式">
            <legend>編碼方式</legend>
            {(
              [
                ["H265_QSV", "H.265 Intel GPU（預設）"],
                ["H265", "H.265 CPU（較慢）"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`btn btn--secondary btn--md${videoCodec === value ? " is-selected" : ""}`}
                disabled={busy}
                aria-pressed={videoCodec === value}
                onClick={() => setVideoCodec(value)}
              >
                {label}
              </button>
            ))}
          </fieldset>
          <div className="shorts-bgm-row">
            <label>
              <span>背景配樂</span>
              <select disabled={busy} value={shortsBgm?.trackId ?? ""} onChange={(e) => chooseBgm(e.target.value)}>
                <option value="">不加背景配樂</option>
                {bgmChoices.map((track, index) => (
                  <option key={track.id} value={track.id}>
                    {String(index + 1).padStart(2, "0")} · {track.fileName}
                  </option>
                ))}
              </select>
            </label>
            {shortsBgm && (
              <label>
                <span>配樂音量 %</span>
                <input
                  type="number"
                  min={0}
                  max={300}
                  disabled={busy}
                  value={bgmVolume}
                  onChange={(e) => setBgmVolume(Number(e.target.value))}
                />
              </label>
            )}
            <span className="inline-notice">
              目前選定 {formatDuration(durationMs)}（不限長度）
              {durationMs > 180_000 && "；超過 3 分鐘，平台可能不會列為 Shorts"}
            </span>
          </div>
        </div>
        {previewSegment && (
          <div ref={cropRef}>
            <ShortsCropFrame
              asset={assets.get(previewSegment.assetId)}
              range={previewSegment}
              value={framing}
              disabled={busy}
              onChange={setFraming}
              onCommit={commitFraming}
            />
          </div>
        )}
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
                      className="btn btn--quiet btn--sm"
                      aria-pressed={previewSegment?.id === segment.id}
                      disabled={busy}
                      onClick={() => {
                        setPreviewSegmentId(segment.id);
                        cropRef.current?.scrollIntoView?.({ block: "nearest" });
                      }}
                    >
                      預覽這段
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
                      onClick={() => setSegments((current) => current.filter((item) => item.id !== segment.id))}
                    >
                      排除
                    </button>
                  </div>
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
            <small>
              使用 {videoCodec === "H265" ? "H.265 CPU" : "H.265 Intel QSV GPU"}；開始前會再次檢查並保留至少 1 GB。
            </small>
          </section>
        )}
        {!busy && (
          <PhotoSoundMissingNotice
            plan={() => ({
              sfxEvents: buildInsertionAudioPlan(project, { purpose: "INTRO" }).sfxEvents.filter((event) =>
                segments.some((item) => item.id === event.instanceId),
              ),
            })}
          />
        )}
        {estimateError && <p className="inline-error">資源檢查沒有完成：{estimateError}</p>}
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
