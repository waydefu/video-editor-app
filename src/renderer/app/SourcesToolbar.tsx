import type { SortMode, ViewMode } from "../../shared/domain";

const SORT_LABELS: Record<SortMode, string> = {
  MANUAL_ORDER: "自訂順序",
  SMART_SEQUENCE: "智慧順序（時間 → 檔名 → 加入）",
  FILE_NAME: "自然檔名",
  CAPTURE_OR_FILE_TIME: "拍攝／檔案時間",
  ADDED_ORDER: "加入順序",
};

interface SourcesToolbarProps {
  sortMode: SortMode;
  viewMode: ViewMode;
  hasAssets: boolean;
  hasMainClips: boolean;
  bgmTrackCount: number;
  subtitleCueCount: number;
  onSortChange(sortMode: SortMode): void;
  onViewModeChange(viewMode: ViewMode): void;
  onOpenMaterialWorkspace(): void;
  onOpenPlaylist(): void;
  onOpenConcatRender(): void;
  onOpenIntroStudio(): void;
  onOpenBgm(): void;
  onOpenSubtitles(): void;
}

export function SourcesToolbar({
  sortMode,
  viewMode,
  hasAssets,
  hasMainClips,
  bgmTrackCount,
  subtitleCueCount,
  onSortChange,
  onViewModeChange,
  onOpenMaterialWorkspace,
  onOpenPlaylist,
  onOpenConcatRender,
  onOpenIntroStudio,
  onOpenBgm,
  onOpenSubtitles,
}: SourcesToolbarProps) {
  return (
    <div className="library-toolbar">
      <div>
        <span className="eyebrow">PROJECT SOURCE MANIFEST</span>
        <h2>素材清單</h2>
      </div>
      <div className="toolbar-actions">
        <label className="sort-control">
          <span>排序</span>
          <select value={sortMode} onChange={(event) => onSortChange(event.target.value as SortMode)}>
            {Object.entries(SORT_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="segmented-control" aria-label="檢視方式">
          <button
            type="button"
            className={viewMode === "GRID" ? "active" : ""}
            onClick={() => onViewModeChange("GRID")}
          >
            網格
          </button>
          <button
            type="button"
            className={viewMode === "LIST" ? "active" : ""}
            onClick={() => onViewModeChange("LIST")}
          >
            清單
          </button>
        </div>
        <button className="secondary-button" type="button" disabled={!hasAssets} onClick={onOpenMaterialWorkspace}>
          素材工作區
        </button>
        <button className="play-all-button" type="button" disabled={!hasMainClips} onClick={onOpenPlaylist}>
          ▶ 總體預覽
        </button>
        <button
          className="concat-button"
          type="button"
          disabled={!hasMainClips}
          title={!hasMainClips ? "正片沒有可供輸出的保留影片片段" : undefined}
          onClick={onOpenConcatRender}
        >
          ⇄ 產出串連預覽
        </button>
        <button className="ai-intro-button" type="button" onClick={onOpenIntroStudio}>
          ✦ AI 精彩片頭
        </button>
        <button className="music-button" type="button" onClick={onOpenBgm}>
          ♫ 配樂 {bgmTrackCount ? `(${bgmTrackCount})` : ""}
        </button>
        <button className="subtitle-button" type="button" onClick={onOpenSubtitles}>
          CC 字幕 {subtitleCueCount ? `(${subtitleCueCount})` : ""}
        </button>
      </div>
    </div>
  );
}
