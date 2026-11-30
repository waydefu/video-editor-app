import { formatDuration } from "../../format";
import { formatClockTenths } from "./helpers";
import type { IntroStudioModel } from "./useIntroStudioModel";

/** Metadata of the selected clip. */
export function SelectedClipMeta({
  selected,
  selectedAsset,
}: Omit<Pick<IntroStudioModel, "selected" | "selectedAsset">, "selected"> & {
  selected: NonNullable<IntroStudioModel["selected"]>;
}) {
  return (
    <div className="selected-clip-meta">
      <div>
        <span className="eyebrow">已選{selectedAsset?.kind === "IMAGE" ? "照片" : "片段"}</span>
        <h3>{selected.fileName}</h3>
        <p>
          {selectedAsset?.kind === "IMAGE"
            ? `顯示 ${formatDuration(selected.outMs - selected.inMs)}`
            : `${formatClockTenths(selected.inMs)} → ${formatClockTenths(selected.outMs)}`}{" "}
          · {selected.reasons.join("／")}
        </p>
        {selected.eventSummary && <p className="semantic-summary">事件：{selected.eventSummary}</p>}
        {selected.peopleSummary?.length ? (
          <p className="semantic-summary">人物：{selected.peopleSummary.join("、")}</p>
        ) : null}
        {selected.locationSummary?.length ? (
          <p className="semantic-summary">地點：{selected.locationSummary.join("、")}</p>
        ) : null}
        {selected.aiWarnings?.length ? (
          <p className="semantic-warning">待核對：{selected.aiWarnings.join("；")}</p>
        ) : null}
      </div>
      <strong>{selected.origin === "MANUAL" ? "手動" : selected.score}</strong>
    </div>
  );
}
