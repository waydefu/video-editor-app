import { LayoutGrid, List, Maximize2, Minimize2 } from "lucide-react";
import type { SortMode, ViewMode } from "../../shared/domain";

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
  /** The library fills the window, for sorting many clips at once. */
  wide: boolean;
  onSortChange(sortMode: SortMode): void;
  onViewModeChange(viewMode: ViewMode): void;
  onWideChange(wide: boolean): void;
}

export function SourcesToolbar({
  sortMode,
  viewMode,
  wide,
  onSortChange,
  onViewModeChange,
  onWideChange,
}: SourcesToolbarProps) {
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
          className="btn btn--quiet btn--md"
          type="button"
          aria-pressed={wide}
          title={wide ? "回到剪輯畫面" : "素材佔滿整個視窗，方便一次排很多段"}
          onClick={() => onWideChange(!wide)}
        >
          {wide ? <Minimize2 {...ICON} /> : <Maximize2 {...ICON} />}
          {wide ? "縮小" : "放大"}
        </button>
      </div>
    </div>
  );
}
