import type { ReactNode } from "react";
import { DEFAULT_IMAGE_DURATION_MS, type SourceAsset } from "../../../shared/domain";
import { retainedDurationMs } from "../../../shared/editing-rules";
import type { AssetCardInsertion } from "../../components/AssetCard";
import { ClipRangeControl } from "../../components/ClipRangeControl";
import { formatBytes, formatDate, formatDuration, formatResolution } from "../../format";
import {
  IconArrowDown,
  IconArrowUp,
  IconClose,
  IconExternalLink,
  IconImagePlus,
  IconInfo,
  IconMaximize,
  IconScissors,
  IconSparkles,
  IconTrash,
  IconVolume,
} from "../../ui/icons";
import { GATE_LABELS, type ClipEditing, type GateKey } from "./useClipEditing";

export interface InspectorOutputRange {
  startMs: number;
  endMs: number;
  sourceDurationMs?: number;
  insertedDurationMs?: number;
}

interface ClipInspectorProps {
  asset: SourceAsset;
  index: number;
  editing: ClipEditing;
  canMoveUp: boolean;
  canMoveDown: boolean;
  externalOpening: boolean;
  mediaInsertions: AssetCardInsertion[];
  availableMediaCount: number;
  insertionOccurrenceCount: number;
  outputRanges?: InspectorOutputRange[];
  outputRangeScopeLabel?: string;
  /** Optional close button (drawer mode). */
  onClose?: () => void;
  onMove(assetId: string, delta: -1 | 1): void;
  onOpen(asset: SourceAsset): void;
  onOpenExternalDirect(asset: SourceAsset): void;
  onOpenExternalOptions(asset: SourceAsset): void;
  onOpenVolume(asset: SourceAsset): void;
  onOpenMaterialAnalysis(asset: SourceAsset): void;
  onOpenMediaInsertion(asset: SourceAsset): void;
  onRemove(asset: SourceAsset): void;
}

function Section({
  icon,
  title,
  aside,
  children,
}: {
  icon: ReactNode;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="sw-section">
      <h3>
        {icon}
        {title}
        {aside && <span className="sw-section__aside">{aside}</span>}
      </h3>
      {children}
    </section>
  );
}

/**
 * Right column of 01 素材. Every control that used to sit on the asset card lives here, bound to the
 * selected asset with the same handlers (see useClipEditing).
 */
export function ClipInspector({
  asset,
  index,
  editing,
  canMoveUp,
  canMoveDown,
  externalOpening,
  mediaInsertions,
  availableMediaCount,
  insertionOccurrenceCount,
  outputRanges,
  outputRangeScopeLabel,
  onClose,
  onMove,
  onOpen,
  onOpenExternalDirect,
  onOpenExternalOptions,
  onOpenVolume,
  onOpenMaterialAnalysis,
  onOpenMediaInsertion,
  onRemove,
}: ClipInspectorProps) {
  const isVideo = asset.kind === "VIDEO";
  const { range, mainAudioGates } = editing;
  const durationMs = asset.mediaInfo?.durationMs;
  const displayTime = asset.mediaInfo?.captureTime ?? asset.fileCreatedAt ?? asset.fileModifiedAt;
  const codec = [asset.mediaInfo?.videoCodec, asset.mediaInfo?.audioCodec].filter(Boolean).join(" / ");
  const hasClipEdits = Boolean(
    asset.mainExclusionRanges?.length ||
    asset.zoomSegments?.length ||
    (asset.previewRange && durationMs && (asset.previewRange.inMs > 0 || asset.previewRange.outMs < durationMs)),
  );
  const hasVolumeEdits = Boolean(asset.volumeSegments?.length);
  const hasInsertionEdits = mediaInsertions.length > 0;
  const kindLabel = isVideo ? "影片" : "照片";

  return (
    <div className="sw-inspector">
      <header className="sw-panel-header">
        <h2>片段設定</h2>
        <div className="sw-inspector__header-actions">
          <button
            className="btn btn--quiet btn--sm btn--icon"
            type="button"
            disabled={!canMoveUp}
            title="上移"
            aria-label={`上移 ${asset.fileName}`}
            onClick={() => onMove(asset.id, -1)}
          >
            <IconArrowUp />
          </button>
          <button
            className="btn btn--quiet btn--sm btn--icon"
            type="button"
            disabled={!canMoveDown}
            title="下移"
            aria-label={`下移 ${asset.fileName}`}
            onClick={() => onMove(asset.id, 1)}
          >
            <IconArrowDown />
          </button>
          {onClose && (
            <button
              className="btn btn--quiet btn--sm btn--icon sw-inspector__close"
              type="button"
              title="關閉"
              aria-label="關閉片段設定"
              onClick={onClose}
            >
              <IconClose />
            </button>
          )}
        </div>
      </header>

      <div className="sw-inspector__body">
        <div className="sw-inspector__identity">
          <span className={`kind-dot ${isVideo ? "" : "image"}`} aria-hidden="true" />
          <div>
            <strong title={asset.fileName}>{asset.fileName}</strong>
            <small>
              {kindLabel} · 第 {String(index + 1).padStart(2, "0")} 段
              {outputRanges?.length
                ? ` · 串連後 ${formatDuration(outputRanges[0].startMs)} → ${formatDuration(outputRanges[0].endMs)}`
                : ""}
            </small>
          </div>
        </div>

        {editing.notice && <p className="inline-notice">{editing.notice}</p>}
        {(editing.error || asset.metadataError) && (
          <p className="inline-error">{editing.error ?? asset.metadataError}</p>
        )}

        <div className="sw-inspector__actions">
          {isVideo ? (
            <button
              className="btn btn--secondary btn--sm"
              type="button"
              disabled={externalOpening}
              title="依副檔名設定，以外部播放器開啟唯讀意圖原檔"
              aria-label={`以外部播放器直接播放 ${asset.fileName}`}
              onClick={() => onOpenExternalDirect(asset)}
              onContextMenu={(event) => {
                event.preventDefault();
                onOpenExternalOptions(asset);
              }}
            >
              <IconExternalLink />
              {externalOpening ? "正在開啟…" : "外部播放器"}
            </button>
          ) : null}
          <button
            className="btn btn--secondary btn--sm"
            type="button"
            title={isVideo ? "放大播放；刪除／排除片段、局部放大" : "在 App 內等比例放大照片"}
            aria-label={isVideo ? `放大預覽 ${asset.fileName}` : `預覽 ${asset.fileName}`}
            onClick={() => onOpen(asset)}
          >
            <IconMaximize />
            放大預覽
          </button>
        </div>

        {isVideo ? (
          <Section
            icon={<IconScissors />}
            title="片段範圍"
            aside={
              range && durationMs
                ? `使用 ${formatDuration(range.outMs - range.inMs)} / ${formatDuration(durationMs)}`
                : undefined
            }
          >
            {range && durationMs ? (
              <ClipRangeControl
                durationMs={durationMs}
                range={range}
                showTimeFields
                onChange={editing.updateRange}
                onCommit={(next) => void editing.commitRange(next)}
              />
            ) : null}
            {asset.mainExclusionRanges?.length ? (
              <p className={`main-exclusion-status ${retainedDurationMs(asset) === 0 ? "is-fully-excluded" : ""}`}>
                {retainedDurationMs(asset) === 0
                  ? "此素材有效範圍已全部排除，不參與正片輸出"
                  : `正片排除 ${asset.mainExclusionRanges.length} 段 · 保留 ${formatDuration(retainedDurationMs(asset))}`}
              </p>
            ) : null}
            <button
              className={`sw-tool-button ${hasClipEdits ? "is-configured" : ""}`}
              type="button"
              title={hasClipEdits ? "已儲存片段修正；點擊查看或調整" : "刪除／排除部分片段、局部放大與高解析片段輸出"}
              aria-label={`刪除／排除部分片段${hasClipEdits ? "，已儲存設定" : ""}`}
              onClick={() => onOpen(asset)}
            >
              <IconScissors />
              {hasClipEdits ? "已設片段" : "片段"}
              {asset.mainExclusionRanges?.length ? ` (${asset.mainExclusionRanges.length})` : ""}
              <small>排除／放大</small>
            </button>
          </Section>
        ) : null}

        <Section icon={<IconVolume />} title="正片音軌">
          <div className="main-audio-gates" aria-label={`${asset.fileName} 正片 Audio`}>
            {(Object.keys(GATE_LABELS) as GateKey[]).map((key) => (
              <label key={key} title={key === "voice" ? "目前沒有獨立配音軌；此開關不會靜音素材人聲。" : undefined}>
                <input
                  type="checkbox"
                  checked={mainAudioGates[key]}
                  onChange={(event) => void editing.saveMainAudioGate(key, event.target.checked)}
                />
                {GATE_LABELS[key]} {mainAudioGates[key] ? "✓" : "–"}
              </label>
            ))}
          </div>
          {isVideo && (
            <>
              <button
                className={`sw-tool-button ${hasVolumeEdits ? "is-configured" : ""}`}
                type="button"
                title={hasVolumeEdits ? "已儲存音量修正；點擊查看或調整" : "設定素材原音的分段音量"}
                aria-label={`音量區段${hasVolumeEdits ? "，已儲存設定" : ""}`}
                onClick={() => onOpenVolume(asset)}
              >
                <IconVolume />
                {hasVolumeEdits ? "已設音量" : "音量"}
                {asset.volumeSegments?.length ? ` (${asset.volumeSegments.length})` : ""}
                <small>編輯音量區段</small>
              </button>
              <label className="sw-check">
                <input
                  type="checkbox"
                  checked={asset.dubWithBgm !== false}
                  disabled={editing.dubBusy}
                  onChange={(event) => void editing.changeDubWithBgm(event.target.checked)}
                />
                <span>
                  <strong>預設勾選：偵測無聲時自動配樂</strong>
                  <small>依本片段 IN／OUT 實測 · 使用配樂頁第一首</small>
                </span>
              </label>
            </>
          )}
        </Section>

        {isVideo && (
          <Section
            icon={<IconImagePlus />}
            title="安插素材"
            aside={mediaInsertions.length ? `${mediaInsertions.length} 個` : undefined}
          >
            <button
              className={`sw-tool-button ${hasInsertionEdits ? "is-configured" : ""}`}
              type="button"
              title={hasInsertionEdits ? "已儲存安插修正；點擊查看或調整" : "在這支影片的指定時間安插照片或影片"}
              aria-label={`於影片時段插入照片或影片${hasInsertionEdits ? "，已儲存設定" : ""}`}
              onClick={() => onOpenMediaInsertion(asset)}
            >
              <IconImagePlus />
              {hasInsertionEdits ? "已設安插" : "安插"}
              {mediaInsertions.length ? ` (${mediaInsertions.length})` : ""}
              <small>安插照片或影片</small>
            </button>
            {mediaInsertions.length > 0 && (
              <div className="photo-insertion-summary" aria-label={`${asset.fileName} 已安插素材`}>
                {[...mediaInsertions]
                  .sort((a, b) => a.atMs - b.atMs || a.sequenceIndex - b.sequenceIndex)
                  .map((item) => (
                    <button type="button" key={item.id} onClick={() => onOpenMediaInsertion(asset)}>
                      <strong>
                        {item.insertedKind === "VIDEO" ? "影片" : "照片"} · {item.insertedFileName}
                      </strong>
                      <span>
                        {formatDuration(item.atMs)} 插入 · 使用 {formatDuration(item.sourceOutMs - item.sourceInMs)}
                      </span>
                    </button>
                  ))}
              </div>
            )}
            {insertionOccurrenceCount > 0 && (
              <button className="btn btn--secondary btn--sm" type="button" onClick={() => onOpen(asset)}>
                插入混音 {insertionOccurrenceCount} 次
              </button>
            )}
            {availableMediaCount === 0 && mediaInsertions.length === 0 && (
              <small className="external-open-hint">加入並排定其他照片或影片後，即可指定插入這支影片的時段。</small>
            )}
          </Section>
        )}

        {!isVideo && (
          <Section icon={<IconImagePlus />} title="照片設定">
            <div className="image-duration-row">
              <label htmlFor={`image-duration-${asset.id}`}>照片顯示時間</label>
              <select
                id={`image-duration-${asset.id}`}
                aria-label={`${asset.fileName} 照片顯示時間`}
                disabled={editing.imageDurationBusy}
                value={asset.imageDurationMs ?? DEFAULT_IMAGE_DURATION_MS}
                onChange={(event) => void editing.changeImageDuration(Number(event.target.value))}
              >
                {[3, 4, 5, 6, 7].map((seconds) => (
                  <option key={seconds} value={seconds * 1000}>
                    {seconds} 秒
                  </option>
                ))}
              </select>
            </div>
            <label className="sw-check">
              <input
                type="checkbox"
                checked={asset.photoSoundEnabled !== false}
                disabled={editing.photoSoundBusy}
                onChange={(event) => void editing.changePhotoSound(event.target.checked)}
              />
              <span>
                <strong>預設相機快門音效</strong>
                <small>沿用沙丘前案核准音效 · 輸出增益 70%</small>
              </span>
            </label>
          </Section>
        )}

        <Section icon={<IconSparkles />} title="AI">
          {!isVideo && (
            <label className="sw-check">
              <input
                type="checkbox"
                checked={editing.photoAnalysisEnabled}
                onChange={(event) => editing.setPhotoAnalysisEnabled(event.target.checked)}
              />
              <span>
                <strong>預設勾選：AI 分析照片</strong>
                <small>物種／物品／地點 → 簡化成可編輯字幕</small>
              </span>
            </label>
          )}
          <button
            className="btn btn--secondary btn--md sw-ai-button"
            type="button"
            disabled={!isVideo && !editing.photoAnalysisEnabled}
            onClick={() => onOpenMaterialAnalysis(asset)}
          >
            <IconSparkles />
            {isVideo ? "影格分析 → 字幕" : "分析照片並產生字幕"}
          </button>
        </Section>

        <Section icon={<IconInfo />} title="檔案資訊">
          <dl className="asset-facts">
            <div>
              <dt>時間</dt>
              <dd>{formatDate(displayTime)}</dd>
            </div>
            <div>
              <dt>大小</dt>
              <dd>{formatBytes(asset.sizeBytes)}</dd>
            </div>
            <div>
              <dt>規格</dt>
              <dd>{formatResolution(asset.mediaInfo?.width, asset.mediaInfo?.height)}</dd>
            </div>
            <div>
              <dt>編碼</dt>
              <dd>{codec || "讀取中／未提供"}</dd>
            </div>
            {outputRanges?.length ? (
              <div>
                <dt>串聯後</dt>
                <dd title={outputRangeScopeLabel}>
                  {outputRanges
                    .map(
                      (outputRange) =>
                        `${formatDuration(outputRange.startMs)}→${formatDuration(outputRange.endMs)}` +
                        (outputRange.sourceDurationMs !== undefined
                          ? `（素材合計 ${formatDuration(outputRange.sourceDurationMs)}${outputRange.insertedDurationMs ? `，含插入 ${formatDuration(outputRange.insertedDurationMs)}` : ""}；疊化後 ${formatDuration(outputRange.endMs - outputRange.startMs)}）`
                          : ""),
                    )
                    .join("、")}
                </dd>
              </div>
            ) : null}
            <div>
              <dt>位置</dt>
              <dd className="source-path" title={asset.sourcePath}>
                {asset.sourcePath}
              </dd>
            </div>
          </dl>
        </Section>

        <button
          className="btn btn--quiet btn--sm btn--danger sw-remove"
          type="button"
          onClick={() => onRemove(asset)}
          title="只從正片排除，不刪除來源檔"
          aria-label={`從正片移除 ${asset.fileName}`}
        >
          <IconTrash />
          從正片移除
        </button>
      </div>
    </div>
  );
}
