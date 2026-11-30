import { formatClockTenths, introThumbnailSignature } from "./helpers";
import {
  IconArrowDown,
  IconArrowUp,
  IconEllipsis,
  IconGrip,
  IconImage,
  IconMusic,
  IconPlay,
  IconRefresh,
  IconScissors,
  IconSparkles,
  IconTrash,
  IconVolume,
  IconWand,
} from "../../ui/icons";
import { INTRO_EDIT_MIN_SEGMENT_MS, INTRO_MIN_SEGMENT_MS, MAX_IMAGE_DURATION_MS } from "../../../shared/domain";
import { formatDuration } from "../../format";
import { ClipRangeControl } from "../ClipRangeControl";
import { InsertionAudioControls } from "../InsertionAudioControls";
import type { IntroStudioModel } from "./useIntroStudioModel";

/** Draggable intro segment cards with toolbar, details and more menu. */
export function SegmentList({
  applyProject,
  assetById,
  beginSuggestionDrag,
  busy,
  changeSegmentSeconds,
  dragSuggestionOver,
  dragTargetSuggestionId,
  draggingSuggestionId,
  expandedSegmentId,
  finishSuggestionDrag,
  insertionAudioByInstance,
  introThumbnails,
  moreMenuSegmentId,
  moveSuggestion,
  mutateProject,
  onOpenMaterialAnalysis,
  outputSegmentMaxMs,
  persistSuggestionRange,
  project,
  projectRef,
  registerThumbnailNode,
  reloadIntroThumbnail,
  removeSuggestion,
  selectedId,
  setExpandedSegmentId,
  setMoreMenuSegmentId,
  setSelectedId,
  setThumbnailErrors,
  suggestions,
  thumbnailErrors,
  updateSuggestion,
}: Pick<
  IntroStudioModel,
  | "applyProject"
  | "assetById"
  | "beginSuggestionDrag"
  | "busy"
  | "changeSegmentSeconds"
  | "dragSuggestionOver"
  | "dragTargetSuggestionId"
  | "draggingSuggestionId"
  | "expandedSegmentId"
  | "finishSuggestionDrag"
  | "insertionAudioByInstance"
  | "introThumbnails"
  | "moreMenuSegmentId"
  | "moveSuggestion"
  | "mutateProject"
  | "onOpenMaterialAnalysis"
  | "outputSegmentMaxMs"
  | "persistSuggestionRange"
  | "project"
  | "projectRef"
  | "registerThumbnailNode"
  | "reloadIntroThumbnail"
  | "removeSuggestion"
  | "selectedId"
  | "setExpandedSegmentId"
  | "setMoreMenuSegmentId"
  | "setSelectedId"
  | "setThumbnailErrors"
  | "suggestions"
  | "thumbnailErrors"
  | "updateSuggestion"
>) {
  return (
    <ol className="suggestion-list">
      {suggestions.map((item, index) => {
        const asset = assetById.get(item.assetId);
        const thumbnailSignature = introThumbnailSignature(item);
        const thumbnailState = introThumbnails[item.id];
        const thumbnailUrl = thumbnailState?.signature === thumbnailSignature ? thumbnailState.url : undefined;
        const audioState = insertionAudioByInstance.get(item.id);
        const detailsExpanded = expandedSegmentId === item.id;
        const moreOpen = moreMenuSegmentId === item.id;
        const durationMs =
          asset?.kind === "IMAGE" ? MAX_IMAGE_DURATION_MS : (asset?.mediaInfo?.durationMs ?? item.outMs);
        const durationWarning =
          item.outMs - item.inMs < INTRO_MIN_SEGMENT_MS || item.outMs - item.inMs > outputSegmentMaxMs;
        return (
          <li
            key={item.id}
            ref={(node) => registerThumbnailNode(item.id, node)}
            data-segment-id={item.id}
            className={`intro-segment-card ${[
              item.id === selectedId ? "is-selected" : "",
              durationWarning ? "is-over-duration-limit" : "",
              item.id === draggingSuggestionId ? "is-dragging" : "",
              draggingSuggestionId && item.id === dragTargetSuggestionId && item.id !== draggingSuggestionId
                ? "is-drag-target"
                : "",
            ]
              .filter(Boolean)
              .join(" ")}`}
            onDragEnter={(event) => dragSuggestionOver(event, item.id)}
            onDragOver={(event) => dragSuggestionOver(event, item.id)}
            onDrop={(event) => {
              event.preventDefault();
              void finishSuggestionDrag();
            }}
          >
            <div className="intro-segment-rail">
              <button
                className="intro-segment-thumbnail"
                type="button"
                data-tooltip="預覽片段｜在右側開啟這一段"
                title="預覽片段｜在右側開啟這一段"
                aria-label={`預覽片頭第 ${index + 1} 段 ${item.fileName}`}
                onClick={() => setSelectedId(item.id)}
              >
                {thumbnailUrl ? (
                  <img
                    src={thumbnailUrl}
                    alt={`片頭第 ${index + 1} 段 ${item.fileName} 第一幀縮圖`}
                    loading="lazy"
                    decoding="async"
                    onError={() => setThumbnailErrors((current) => ({ ...current, [item.id]: true }))}
                  />
                ) : thumbnailErrors[item.id] ? (
                  <span
                    className="intro-thumbnail-error"
                    role="status"
                    aria-label={`片頭第 ${index + 1} 段縮圖載入失敗`}
                  >
                    !
                  </span>
                ) : (
                  <span role="status" aria-label={`正在載入片頭第 ${index + 1} 段第一幀縮圖`}>
                    <IconImage />
                  </span>
                )}
                <span className="intro-thumbnail-duration" aria-hidden="true">
                  {formatDuration(item.outMs - item.inMs)}
                </span>
              </button>
            </div>
            <div className="intro-segment-body">
              <div className="intro-segment-header">
                <button
                  className="suggestion-select"
                  type="button"
                  draggable={!busy}
                  disabled={busy}
                  title={`選擇／預覽片頭第 ${index + 1} 段`}
                  aria-label={`選擇並拖曳片頭第 ${index + 1} 段 ${item.fileName}`}
                  onClick={() => setSelectedId(item.id)}
                  onDragStart={(event) => beginSuggestionDrag(event, item.id)}
                  onDragEnd={() => void finishSuggestionDrag()}
                >
                  <span className="intro-drag-handle" aria-hidden="true">
                    <IconGrip />
                  </span>
                  <span className="intro-order-number">{String(index + 1).padStart(2, "0")}</span>
                  <strong title={item.fileName}>{item.fileName}</strong>
                </button>
                <span className="intro-segment-duration" title="片段長度">
                  {formatDuration(item.outMs - item.inMs)}
                </span>
              </div>
              {asset?.kind === "VIDEO" && durationMs > 0 && (
                <div className="intro-source-range">
                  <span>
                    來源片段 {formatClockTenths(item.inMs)} → {formatClockTenths(item.outMs)}
                  </span>
                  <span className="intro-source-range__track" aria-hidden="true">
                    <i
                      style={{
                        left: `${Math.min(100, (item.inMs / durationMs) * 100)}%`,
                        width: `${Math.max(1.5, Math.min(100, ((item.outMs - item.inMs) / durationMs) * 100))}%`,
                      }}
                    />
                  </span>
                </div>
              )}
              <div className="intro-segment-tags">
                <span className="intro-tag is-score">
                  <IconSparkles size={12} />
                  {item.origin === "MANUAL" ? "手動片段" : `精彩分數 ${item.score}`}
                </span>
                {item.storyRelevanceScore !== undefined && (
                  <span className="intro-tag">故事相關 {item.storyRelevanceScore}</span>
                )}
                {item.reasons.map((reason) => (
                  <span className="intro-tag" key={reason}>
                    {reason}
                  </span>
                ))}
              </div>
              <div className="intro-segment-toolbar" role="toolbar" aria-label={`片頭第 ${index + 1} 段快速操作`}>
                <button
                  className={`intro-icon-action ${item.id === selectedId ? "is-selected" : ""}`}
                  type="button"
                  data-tooltip="預覽片段｜在右側開啟並播放此片段"
                  aria-label={`預覽片頭第 ${index + 1} 段 ${item.fileName}`}
                  aria-pressed={item.id === selectedId}
                  onClick={() => setSelectedId(item.id)}
                >
                  <IconPlay />
                </button>
                <button
                  className={`intro-icon-action ${detailsExpanded ? "is-selected" : ""}`}
                  type="button"
                  data-tooltip="裁切與長度｜調整片段起訖與顯示秒數"
                  aria-label={`調整片頭第 ${index + 1} 段裁切與長度`}
                  aria-expanded={detailsExpanded}
                  aria-controls={`intro-details-${item.id}`}
                  onClick={() => {
                    setSelectedId(item.id);
                    setExpandedSegmentId(detailsExpanded ? undefined : item.id);
                  }}
                >
                  <IconScissors />
                </button>
                <button
                  className={`intro-icon-action ${audioState?.hasSourceAudio && audioState.gates.original ? "is-enabled" : "is-disabled"}`}
                  type="button"
                  data-tooltip={
                    audioState?.hasSourceAudio ? "原始音訊｜開啟設定並確認此片段原音" : "原始音訊｜此素材沒有可用原音"
                  }
                  aria-label={`${item.fileName} 原始音訊${audioState?.hasSourceAudio && audioState.gates.original ? "已開啟" : "未開啟"}`}
                  disabled={!audioState?.hasSourceAudio}
                  onClick={() => setExpandedSegmentId(item.id)}
                >
                  <IconVolume />
                </button>
                <button
                  className={`intro-icon-action ${audioState?.bgmEnabled ? "is-enabled" : "is-disabled"}`}
                  type="button"
                  data-tooltip={`背景音樂｜${audioState?.bgmEnabled ? `已使用 ${audioState.bgmTrackName ?? "BGM"}` : "開啟設定或選擇 BGM"}`}
                  aria-label={`${item.fileName} 背景音樂${audioState?.bgmEnabled ? "已開啟" : "未開啟"}`}
                  onClick={() => setExpandedSegmentId(item.id)}
                >
                  <IconMusic />
                </button>
                <button
                  className={`intro-icon-action ${audioState?.sfxEnabled ? "is-enabled" : "is-disabled"}`}
                  type="button"
                  data-tooltip={
                    asset?.kind === "IMAGE"
                      ? `效果音｜${audioState?.sfxEnabled ? "相機快門已開啟" : "開啟設定以使用快門聲"}`
                      : "效果音｜影片片段目前沒有照片快門 SFX"
                  }
                  aria-label={`${item.fileName} 效果音${audioState?.sfxEnabled ? "已開啟" : "未開啟"}`}
                  disabled={asset?.kind !== "IMAGE"}
                  onClick={() => setExpandedSegmentId(item.id)}
                >
                  <IconImage />
                </button>
                <button
                  className="intro-icon-action intro-remove-button"
                  type="button"
                  data-tooltip="刪除片段｜只從片頭移除，不刪除來源檔"
                  aria-label={`從片頭移除 ${item.fileName} ${formatDuration(item.inMs)} 到 ${formatDuration(item.outMs)}；不刪除來源檔`}
                  disabled={busy}
                  onClick={() => void removeSuggestion(item.id)}
                >
                  <IconTrash />
                </button>
                <div className="intro-more-menu-wrap">
                  <button
                    className={`intro-icon-action ${moreOpen ? "is-selected" : ""}`}
                    type="button"
                    data-tooltip="更多設定｜排序、分析與重新載入縮圖"
                    aria-label={`片頭第 ${index + 1} 段更多設定`}
                    aria-expanded={moreOpen}
                    aria-controls={`intro-more-${item.id}`}
                    onClick={() => setMoreMenuSegmentId(moreOpen ? undefined : item.id)}
                  >
                    <IconEllipsis />
                  </button>
                  {moreOpen && (
                    <div id={`intro-more-${item.id}`} className="intro-more-menu" role="menu">
                      <button
                        role="menuitem"
                        type="button"
                        disabled={busy || index === 0}
                        onClick={() => {
                          setMoreMenuSegmentId(undefined);
                          void moveSuggestion(index, -1);
                        }}
                      >
                        <IconArrowUp /> 往前一個順位
                      </button>
                      <button
                        role="menuitem"
                        type="button"
                        disabled={busy || index === suggestions.length - 1}
                        onClick={() => {
                          setMoreMenuSegmentId(undefined);
                          void moveSuggestion(index, 1);
                        }}
                      >
                        <IconArrowDown /> 往後一個順位
                      </button>
                      {onOpenMaterialAnalysis && asset && (
                        <button
                          role="menuitem"
                          type="button"
                          onClick={() => {
                            setMoreMenuSegmentId(undefined);
                            onOpenMaterialAnalysis(asset);
                          }}
                        >
                          <IconWand /> 影像分析與字幕
                        </button>
                      )}
                      <button role="menuitem" type="button" onClick={() => reloadIntroThumbnail(item.id)}>
                        <IconRefresh /> 重新載入縮圖
                      </button>
                    </div>
                  )}
                </div>
              </div>
              {detailsExpanded && (
                <div className="intro-segment-details" id={`intro-details-${item.id}`}>
                  {asset?.kind === "VIDEO" && (
                    <ClipRangeControl
                      compact
                      showTimeFields
                      minimumRangeMs={INTRO_EDIT_MIN_SEGMENT_MS}
                      durationMs={durationMs}
                      range={{ inMs: item.inMs, outMs: item.outMs }}
                      onChange={(range, changed) => updateSuggestion(item.id, range.inMs, range.outMs, changed)}
                      onCommit={(range) => void persistSuggestionRange(item.id, range.inMs, range.outMs)}
                    />
                  )}
                  <label className="intro-segment-seconds">
                    <span>{asset?.kind === "IMAGE" ? "照片顯示秒數" : "檢看片段秒數"}</span>
                    <input
                      aria-label={`${item.fileName}片段秒數`}
                      type="number"
                      min={INTRO_EDIT_MIN_SEGMENT_MS / 1000}
                      max={asset?.kind === "VIDEO" ? (asset.mediaInfo?.durationMs ?? item.outMs) / 1000 : undefined}
                      step="0.1"
                      disabled={busy}
                      value={((item.outMs - item.inMs) / 1000).toFixed(1)}
                      onChange={(event) => changeSegmentSeconds(item, Number(event.target.value))}
                      onBlur={() => void persistSuggestionRange(item.id, item.inMs, item.outMs)}
                    />
                    <small>
                      可自由設定；建議每段 {formatDuration(INTRO_MIN_SEGMENT_MS)}–{formatDuration(outputSegmentMaxMs)}
                    </small>
                  </label>
                  {asset && (
                    <InsertionAudioControls
                      project={projectRef.current}
                      scope="INTRO"
                      instanceId={item.id}
                      asset={asset}
                      value={item.insertionAudio}
                      onProjectUpdated={applyProject}
                      disabled={busy}
                      onSave={(next) => mutateProject(() => window.sourceApp.setInsertionAudio("INTRO", item.id, next))}
                      compact
                    />
                  )}
                </div>
              )}
              {durationWarning && (
                <p className="intro-segment-over-limit" role="status">
                  目前為 {formatDuration(item.outMs - item.inMs)}
                  ，超出建議範圍；只顯示提醒，不會限制、拉回或截短成片。
                </p>
              )}
            </div>
            {index < suggestions.length - 1 && (
              <span className="intro-crossfade-hint" aria-hidden="true">
                {project.timelineTransitionSeconds} 秒疊化
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
