import type { SubtitleCue, SubtitlePreviewStyle } from "../../../shared/domain";
import {
  resolveSubtitleCuePosition,
  subtitleFrameFontSize,
  subtitleFrameOutlineWidth,
  subtitleFrameShadowSize,
} from "../../../shared/subtitle-text";

/** Combines two adjacent AI visual drafts into one pending draft (the earlier cue keeps its identity). */
export function mergeVisualDraftCues(selected: SubtitleCue, neighbor: SubtitleCue) {
  const first = selected.startMs <= neighbor.startMs ? selected : neighbor;
  const second = first.id === selected.id ? neighbor : selected;
  const merged: SubtitleCue = {
    ...first,
    startMs: Math.min(first.startMs, second.startMs),
    endMs: Math.max(first.endMs, second.endMs),
    text: [first.text.trim(), second.text.trim()].filter(Boolean).join("\n"),
    visualSummary: [first.visualSummary, second.visualSummary].filter(Boolean).join("；") || undefined,
    eventSummary: [first.eventSummary, second.eventSummary].filter(Boolean).join("；") || undefined,
    peopleSummary: [...new Set([...(first.peopleSummary ?? []), ...(second.peopleSummary ?? [])])],
    locationSummary: [...new Set([...(first.locationSummary ?? []), ...(second.locationSummary ?? [])])],
    animalSpecies: [...new Set([...(first.animalSpecies ?? []), ...(second.animalSpecies ?? [])])],
    reviewStatus: "DRAFT",
    userEdited: true,
  };
  return { first, second, merged };
}

/**
 * Splits a visual draft at the whitespace closest to the text midpoint (or the exact midpoint) and at the
 * time midpoint. Returns undefined when the cue is too short to split. `newId` is only called on success.
 */
export function splitVisualDraftCue(selected: SubtitleCue, newId: () => string) {
  const text = selected.text.trim();
  if (text.length < 2 || selected.endMs - selected.startMs < 2) return undefined;
  const target = Math.floor(text.length / 2);
  const whitespaceBreaks = [...text.matchAll(/\s+/g)].map((match) => match.index ?? 0);
  const splitAt = whitespaceBreaks.length
    ? whitespaceBreaks.reduce(
        (closest, position) => (Math.abs(position - target) < Math.abs(closest - target) ? position : closest),
        whitespaceBreaks[0],
      )
    : target;
  const firstText = text.slice(0, splitAt).trim();
  const secondText = text.slice(splitAt).trim();
  if (!firstText || !secondText) return undefined;
  const midpointMs = Math.round((selected.startMs + selected.endMs) / 2);
  const secondCue: SubtitleCue = {
    ...selected,
    id: newId(),
    startMs: midpointMs,
    text: secondText,
    reviewStatus: "DRAFT",
    userEdited: true,
  };
  const firstCue: SubtitleCue = {
    ...selected,
    endMs: midpointMs,
    text: firstText,
    reviewStatus: "DRAFT",
    userEdited: true,
  };
  return { firstCue, secondCue };
}

function placement(cue: SubtitleCue) {
  return {
    startMs: cue.startMs,
    endMs: cue.endMs,
    sourceAssetId: cue.sourceAssetId,
    sourceInMs: cue.sourceInMs,
    sourceOutMs: cue.sourceOutMs,
  };
}

/** Swaps the time/source placement of two cues; both return to DRAFT and are marked user-edited. */
export function swapCuePlacements(cues: SubtitleCue[], currentCue: SubtitleCue, neighbor: SubtitleCue): SubtitleCue[] {
  const currentPlacement = placement(currentCue);
  const neighborPlacement = placement(neighbor);
  return cues.map((cue) =>
    cue.id === currentCue.id
      ? { ...cue, ...neighborPlacement, reviewStatus: "DRAFT" as const, userEdited: true }
      : cue.id === neighbor.id
        ? { ...cue, ...currentPlacement, reviewStatus: "DRAFT" as const, userEdited: true }
        : cue,
  );
}

/** Plain click selects one cue; Shift+click selects the visible range from the anchor to the clicked cue. */
export function nextSelectedCueIds(
  visibleCues: SubtitleCue[],
  anchorId: string | undefined,
  cue: SubtitleCue,
  shiftKey: boolean,
): Set<string> {
  const anchorIndex = anchorId ? visibleCues.findIndex((item) => item.id === anchorId) : -1;
  const currentIndex = visibleCues.findIndex((item) => item.id === cue.id);
  return shiftKey && anchorIndex >= 0 && currentIndex >= 0
    ? new Set(
        visibleCues
          .slice(Math.min(anchorIndex, currentIndex), Math.max(anchorIndex, currentIndex) + 1)
          .map((item) => item.id),
      )
    : new Set([cue.id]);
}

/** CSS for the 480P preview subtitle overlay, mirroring the burned ASS anchor behaviour. */
export function buildOverlayStyle(
  position: ReturnType<typeof resolveSubtitleCuePosition>,
  subtitleStyle: SubtitlePreviewStyle,
  previewCanvasUnit: number,
) {
  const anchor = position.anchor;
  return {
    left: `${position.xPercent}%`,
    top: `${position.yPercent}%`,
    // Grow the block the same way the burned ASS anchor does (top-down for
    // TOP, bottom-up for BOTTOM), otherwise multi-line previews drift.
    transform:
      anchor === "BOTTOM"
        ? "translate(-50%, -100%)"
        : anchor === "TOP"
          ? "translate(-50%, 0)"
          : "translate(-50%, -50%)",
    color: subtitleStyle.textColor,
    fontSize: `${subtitleFrameFontSize(subtitleStyle.fontSizePx, 480) * previewCanvasUnit}cqh`,
    WebkitTextStroke: `${subtitleFrameOutlineWidth(subtitleStyle.outlineWidthPx, 480) * previewCanvasUnit}cqh #000000`,
    textShadow: subtitleStyle.shadowEnabled
      ? `${subtitleFrameShadowSize(subtitleStyle.fontSizePx, 480) * previewCanvasUnit}cqh ${subtitleFrameShadowSize(subtitleStyle.fontSizePx, 480) * previewCanvasUnit}cqh 0 #000`
      : "none",
  };
}
