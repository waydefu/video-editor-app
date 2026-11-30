import { ArrowLeftRight, Captions, Ellipsis, LayoutGrid, List, Music, Play, Scissors, Sparkles } from "lucide-react";
import type { SortMode, ViewMode } from "../../shared/domain";
import { MenuButton, type MenuEntry } from "../ui/MenuButton";

const SORT_LABELS: Record<SortMode, string> = {
  MANUAL_ORDER: "自訂順序",
  SMART_SEQUENCE: "智慧順序（時間 → 檔名 → 加入）",
  FILE_NAME: "自然檔名",
  CAPTURE_OR_FILE_TIME: "拍攝／檔案時間",
  ADDED_ORDER: "加入順序",
};

const ICON = { size: 16, strokeWidth: 1.5, "aria-hidden": true } as const;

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
  const moreItems: MenuEntry[] = [
    {
      id: "material",
      label: "素材工作區",
      icon: <Scissors {...ICON} />,
      disabled: !hasAssets,
      onSelect: onOpenMaterialWorkspace,
    },
    {
      id: "concat",
      label: "輸出串連預覽",
      icon: <ArrowLeftRight {...ICON} />,
      disabled: !hasMainClips,
      title: hasMainClips ? undefined : "正片沒有可供輸出的保留影片片段",
      onSelect: onOpenConcatRender,
    },
    { id: "sep", kind: "separator" },
    { id: "intro", label: "AI 精彩片頭", icon: <Sparkles {...ICON} />, onSelect: onOpenIntroStudio },
    {
      id: "bgm",
      label: `配樂${bgmTrackCount ? ` (${bgmTrackCount})` : ""}`,
      icon: <Music {...ICON} />,
      onSelect: onOpenBgm,
    },
    {
      id: "subtitles",
      label: `CC 字幕${subtitleCueCount ? ` (${subtitleCueCount})` : ""}`,
      icon: <Captions {...ICON} />,
      onSelect: onOpenSubtitles,
    },
  ];

  return (
    <div className="library-toolbar">
      <div className="toolbar-actions">
        <label className="sort-control">
          <span className="sr-only">排序</span>
          <select value={sortMode} onChange={(event) => onSortChange(event.target.value as SortMode)}>
            {Object.entries(SORT_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="segmented-control" role="group" aria-label="檢視方式">
          <button
            type="button"
            className={viewMode === "GRID" ? "active" : ""}
            aria-pressed={viewMode === "GRID"}
            aria-label="網格"
            title="網格"
            onClick={() => onViewModeChange("GRID")}
          >
            <LayoutGrid {...ICON} />
          </button>
          <button
            type="button"
            className={viewMode === "LIST" ? "active" : ""}
            aria-pressed={viewMode === "LIST"}
            aria-label="清單"
            title="清單"
            onClick={() => onViewModeChange("LIST")}
          >
            <List {...ICON} />
          </button>
        </div>
        <button
          className="btn btn--secondary btn--md"
          type="button"
          title="總體預覽"
          disabled={!hasMainClips}
          onClick={onOpenPlaylist}
        >
          <Play {...ICON} />
          <span className="collapse-label">總體預覽</span>
        </button>
        <MenuButton
          label="更多"
          icon={<Ellipsis {...ICON} />}
          items={moreItems}
          align="end"
          collapseLabel
          triggerClassName="btn btn--secondary btn--md"
        />
      </div>
    </div>
  );
}
