import { memo, useEffect, useRef, useState } from "react";
import { DEFAULT_IMAGE_DURATION_MS, type PreviewRange, type SourceAsset, type ViewMode } from "../../shared/domain";
import { retainedDurationMs } from "../../shared/editing-rules";
import { filenameDisplayPriority } from "../filename-display";
import { formatBytes, formatDuration } from "../format";
import { MenuButton, type MenuEntry } from "../ui/MenuButton";
import {
  IconEllipsis,
  IconGrip,
  IconImagePlus,
  IconPlay,
  IconScissors,
  IconSubtitles,
  IconVolumeOff,
} from "../ui/icons";
import { userErrorMessage } from "../user-error";
import { DualRange } from "./ClipRangeControl";

export type AssetCardInsertion = import("../../shared/domain").MediaInsertion & {
  insertedFileName: string;
  insertedKind: "VIDEO" | "IMAGE";
};

interface AssetCardProps {
  asset: SourceAsset;
  index: number;
  previousFileName?: string;
  nextFileName?: string;
  viewMode: ViewMode;
  selected: boolean;
  /** Roving tabindex: only one card is in the tab order. */
  tabbable: boolean;
  insertionCount: number;
  subtitleCount: number;
  onSelect(assetId: string): void;
  /** Select and start playing in the viewer. */
  onPlay(assetId: string): void;
  onRemove(asset: SourceAsset): void;
  onAssetUpdated(asset: SourceAsset): void;
  onOpenExternalDirect(asset: SourceAsset): void;
  onOpenExternalOptions(asset: SourceAsset): void;
  externalOpening: boolean;
  dragging: boolean;
  dragTarget: boolean;
  onGridDragStart(assetId: string): void;
  onGridDragEnter(assetId: string): void;
  onGridDragEnd(): void;
  /** A trim handle moved: show that moment of the source. */
  onTrimPreview(assetId: string, sourceMs: number): void;
  /** Resolves false when the range was refused. */
  onTrim(assetId: string, range: PreviewRange): Promise<boolean>;
}

/** "4K" / "1080p" style label; undefined while metadata is not read yet. */
function resolutionLabel(asset: SourceAsset): string | undefined {
  const { width, height } = asset.mediaInfo ?? {};
  if (!width || !height) return undefined;
  const long = Math.max(width, height);
  return long >= 3800 ? "4K" : `${Math.min(width, height)}p`;
}

function AssetCardImpl({
  asset,
  index,
  previousFileName,
  nextFileName,
  viewMode,
  selected,
  tabbable,
  insertionCount,
  subtitleCount,
  onSelect,
  onPlay,
  onRemove,
  onAssetUpdated,
  onOpenExternalDirect,
  onOpenExternalOptions,
  externalOpening,
  dragging,
  dragTarget,
  onGridDragStart,
  onGridDragEnter,
  onGridDragEnd,
  onTrimPreview,
  onTrim,
}: AssetCardProps) {
  const rootRef = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  const [thumbnailUrl, setThumbnailUrl] = useState<string>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  /** The trim handles and the menu sit on a draggable card; pressing them must not pick up the card. */
  const pressedControl = useRef(false);
  const isList = viewMode === "LIST";

  useEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
      },
      { rootMargin: "280px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const startDrag = (event: React.DragEvent<HTMLElement>) => {
    if (isList || pressedControl.current) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", asset.id);
    onGridDragStart(asset.id);
  };

  useEffect(() => {
    if (!visible) return;
    let active = true;
    let completed = false;
    const shouldRefreshMetadata = asset.metadataState !== "READY";
    setLoading(true);
    setError(undefined);

    void Promise.all([
      asset.metadataState === "READY" ? Promise.resolve(asset) : window.sourceApp.ensureMetadata(asset.id),
      window.sourceApp.ensurePreview(asset.id, "THUMBNAIL"),
    ])
      .then(([updated, preview]) => {
        if (!active) return;
        completed = true;
        if (shouldRefreshMetadata) onAssetUpdated(updated);
        setThumbnailUrl(preview.url);
      })
      .catch((reason: unknown) => {
        completed = true;
        if (!active || (reason instanceof Error && reason.name === "AbortError")) return;
        setError(userErrorMessage(reason));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (!completed) void window.sourceApp.cancelPreview(asset.id, "THUMBNAIL");
    };
  }, [asset.id, asset.metadataState, visible]);

  const isVideo = asset.kind === "VIDEO";
  const durationMs = asset.mediaInfo?.durationMs;
  const usedMs = isVideo && durationMs ? retainedDurationMs(asset) : undefined;
  const trimmed = usedMs !== undefined && durationMs !== undefined && usedMs < durationMs;
  const duration = isVideo
    ? trimmed
      ? `${formatDuration(usedMs)} / ${formatDuration(durationMs)}`
      : formatDuration(durationMs)
    : `${(asset.imageDurationMs ?? DEFAULT_IMAGE_DURATION_MS) / 1000} 秒`;
  const range = asset.previewRange;
  const stored = range ?? { inMs: 0, outMs: durationMs ?? 0 };
  const [trim, setTrim] = useState(stored);
  useEffect(() => setTrim(stored), [stored.inMs, stored.outMs]);
  const rangeTrimmed = Boolean(range && durationMs && (range.inMs > 0 || range.outMs < durationMs));
  const hasClipEdits = rangeTrimmed || Boolean(asset.mainExclusionRanges?.length || asset.zoomSegments?.length);
  const originalOff = asset.mainAudioGates?.original === false;
  const fileNamePriority = isList ? "START" : filenameDisplayPriority(asset.fileName, [previousFileName, nextFileName]);
  const resolution = resolutionLabel(asset);
  const spec = [isVideo ? resolution : "照片", formatBytes(asset.sizeBytes)].filter(Boolean).join(" · ");
  const status = (
    <span className="card-status" aria-label="狀態">
      {hasClipEdits && (
        <span title="已修剪／排除片段" aria-label="已修剪">
          <IconScissors />
        </span>
      )}
      {insertionCount > 0 && (
        <span title={`已安插 ${insertionCount} 個素材`} aria-label={`已安插 ${insertionCount} 個`}>
          <IconImagePlus />
          {insertionCount}
        </span>
      )}
      {subtitleCount > 0 && (
        <span title={`字幕 ${subtitleCount} 則`} aria-label={`字幕 ${subtitleCount} 則`}>
          <IconSubtitles />
          {subtitleCount}
        </span>
      )}
      {originalOff && (
        <span title="原音已關閉" aria-label="原音已關閉">
          <IconVolumeOff />
        </span>
      )}
    </span>
  );

  const thumb = thumbnailUrl ? (
    <img src={thumbnailUrl} alt="" loading="lazy" draggable={false} />
  ) : (
    <span className={`thumb-placeholder ${error ? "is-error" : ""}`} title={error}>
      {loading ? <span className="spinner" /> : <span className="fallback-icon">{isVideo ? "▶" : "▧"}</span>}
    </span>
  );

  const menuItems: MenuEntry[] = [
    ...(isVideo
      ? ([
          {
            id: "external",
            label: "以外部播放器開啟",
            icon: <IconPlay />,
            disabled: externalOpening,
            onSelect: () => onOpenExternalDirect(asset),
          },
          { id: "external-options", label: "外部播放器選項…", onSelect: () => onOpenExternalOptions(asset) },
          { id: "sep", kind: "separator" },
        ] as MenuEntry[])
      : []),
    { id: "remove", label: "從正片移除", onSelect: () => onRemove(asset) },
  ];

  return (
    <article
      ref={rootRef}
      className={`asset-card ${isList ? "is-list" : ""} ${selected ? "is-selected" : ""} ${dragging ? "is-dragging" : ""} ${dragTarget ? "is-drag-target" : ""}`}
      aria-label={`${isVideo ? "影片" : "照片"} ${asset.fileName}，順序 ${index + 1}`}
      aria-current={selected ? "true" : undefined}
      aria-grabbed={dragging}
      data-asset-id={asset.id}
      tabIndex={tabbable ? 0 : -1}
      draggable={!isList}
      onPointerDownCapture={(event) => {
        const control = (event.target as HTMLElement).closest("input, .dual-range, .card-menu");
        pressedControl.current = Boolean(control);
      }}
      onDragStart={startDrag}
      onDragEnter={(event) => {
        if (!isList) {
          event.preventDefault();
          onGridDragEnter(asset.id);
        }
      }}
      onDragOver={(event) => {
        if (!isList) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        onGridDragEnd();
      }}
      onDragEnd={onGridDragEnd}
      onClick={() => onSelect(asset.id)}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && (event.key === "Enter" || (event.key === " " && !selected))) {
          event.preventDefault();
          onSelect(asset.id);
        }
      }}
    >
      {isList ? (
        <>
          <span className="list-thumb">{thumb}</span>
          <span className="sequence-number">{String(index + 1).padStart(2, "0")}</span>
          <span className={`kind-dot ${isVideo ? "" : "image"}`} aria-hidden="true" />
          <h3 className="card-name" title={asset.fileName}>
            {asset.fileName}
          </h3>
          <span className="card-duration">{duration}</span>
          {status}
        </>
      ) : (
        <>
          <div className="thumb-frame">
            {thumb}
            <span className="sequence-number">{String(index + 1).padStart(2, "0")}</span>
            <span className="drag-sort-hint" title="拖曳調整順序">
              <IconGrip />
            </span>
            <span className="duration-chip">{duration}</span>
            {isVideo && (
              <button
                className="card-play-button"
                type="button"
                aria-label={`播放 ${asset.fileName}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onPlay(asset.id);
                }}
              >
                <IconPlay />
              </button>
            )}
            <span className="card-menu" onClick={(event) => event.stopPropagation()}>
              <MenuButton
                label={`更多動作 ${asset.fileName}`}
                title="更多"
                iconOnly
                icon={<IconEllipsis />}
                items={menuItems}
                align="end"
                triggerClassName="card-menu-button"
              />
            </span>
          </div>
          {isVideo && durationMs ? (
            <div className="card-trim" onClick={(event) => event.stopPropagation()}>
              <DualRange
                durationMs={durationMs}
                range={trim}
                label={`${asset.fileName} `}
                tabIndex={tabbable ? 0 : -1}
                onChange={(next, changed) => {
                  setTrim(next);
                  onTrimPreview(asset.id, changed === "IN" ? next.inMs : Math.max(next.inMs, next.outMs - 100));
                }}
                onCommit={(next) => {
                  if (next.inMs !== stored.inMs || next.outMs !== stored.outMs)
                    void onTrim(asset.id, next).then((saved) => saved || setTrim(stored));
                }}
              />
            </div>
          ) : null}
          <div className="asset-body">
            <div className="asset-heading">
              <span className={`kind-dot ${isVideo ? "" : "image"}`} aria-hidden="true" />
              <h3
                className={fileNamePriority === "END" ? "prefer-filename-end" : "prefer-filename-start"}
                title={asset.fileName}
              >
                {asset.fileName}
              </h3>
            </div>
            <div className="asset-spec">
              <span>{spec}</span>
              {status}
            </div>
          </div>
        </>
      )}
    </article>
  );
}

export const AssetCard = memo(AssetCardImpl);
