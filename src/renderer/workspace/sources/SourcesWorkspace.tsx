import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { PreviewRange, ProjectManifest, SourceAsset, ViewMode } from "../../../shared/domain";
import { AssetGrid, type AssetGridProps } from "../../app/AssetGrid";
import { NO_CARD_INSERTIONS, type AssetInsertionData } from "../../app/selectors";
import type { AssetOutputRange } from "../../app/types";
import type { FilmClock } from "../../film/film-clock";
import { clipIndexAt, filmClips, filmTimeOf, type TimelineOverviewModel } from "../../film/film-model";
import { activeModal } from "../../modal-focus";
import { ColumnDivider } from "../../ui/ColumnDivider";
import { userErrorMessage } from "../../user-error";
import { ClipBar } from "./ClipBar";
import { ClipInspector } from "./ClipInspector";
import { FilmViewer } from "./FilmViewer";
import { useClipEditing } from "./useClipEditing";

type GridPassThrough = Pick<
  AssetGridProps,
  | "externalOpeningId"
  | "draggingAssetId"
  | "dragTargetAssetId"
  | "onOpenExternalDirect"
  | "onOpenExternalOptions"
  | "onRemove"
  | "onAssetUpdated"
  | "onGridDragStart"
  | "onGridDragEnter"
  | "onGridDragEnd"
>;

export interface SourcesWorkspaceProps extends GridPassThrough {
  project: ProjectManifest;
  assets: SourceAsset[];
  film: TimelineOverviewModel;
  clock: FilmClock;
  viewMode: ViewMode;
  /** The library takes the whole width; the film is hidden until it is made small again. */
  wideLibrary: boolean;
  selectedAssetId?: string;
  onSelectedAssetChange(assetId: string): void;
  insertionDataByAsset: Map<string, AssetInsertionData>;
  outputRangesByAsset: Map<string, AssetOutputRange[]>;
  gridOutputIncludeIntro: boolean;
  /** Library panel header (count + import) and toolbar (sort, view mode). */
  header: ReactNode;
  toolbar: ReactNode;
  /** Below the grid, inside the library scroll area (待決定區、最近移除…). */
  footer: ReactNode;
  onOpen(asset: SourceAsset): void;
  onOpenVolume(asset: SourceAsset): void;
  onOpenMaterialAnalysis(asset: SourceAsset): void;
  onOpenMediaInsertion(asset: SourceAsset): void;
  onProjectUpdated(project: ProjectManifest): void;
  onMove(assetId: string, delta: -1 | 1): void;
  /** Leaves the full-width library so the film is visible. */
  onShowFilm(): void;
  onError(message: string): void;
}

/** The film with the selected clip's tools under it, and 更多設定 on demand. */
function SelectedClip({
  asset,
  onlyInIntro,
  index,
  assets,
  moreOpen,
  onToggleMore,
  onClipReached,
  props,
}: {
  asset: SourceAsset;
  onlyInIntro: boolean;
  index: number;
  assets: SourceAsset[];
  moreOpen: boolean;
  onToggleMore(): void;
  onClipReached(assetId: string): void;
  props: SourcesWorkspaceProps;
}) {
  const { film, clock } = props;
  const editing = useClipEditing({
    asset,
    onShowFrame: (sourceMs) => clock.showFrame({ assetId: asset.id, sourceMs }),
    onAssetUpdated: props.onAssetUpdated,
    onProjectUpdated: props.onProjectUpdated,
  });
  const insertionData = props.insertionDataByAsset.get(asset.id);
  return (
    <>
      <FilmViewer
        project={props.project}
        film={film}
        clock={clock}
        selectedAssetId={asset.id}
        onClipReached={onClipReached}
        onEnlarge={() => props.onOpen(asset)}
      >
        {onlyInIntro ? (
          <p className="clip-bar clip-bar__notice" role="status">
            這一段只用在片頭，請到「片頭」分頁調整。
          </p>
        ) : (
          /* Remounted per clip so a half-typed time or an open trim bar never carries over to another clip. */
          <ClipBar
            key={asset.id}
            asset={asset}
            editing={editing}
            clock={clock}
            canMoveUp={index > 0}
            canMoveDown={index < assets.length - 1}
            moreOpen={moreOpen}
            playheadSourceMs={() => {
              const clips = filmClips(film);
              const { timeMs, peek } = clock.get();
              if (peek) return peek.assetId === asset.id ? peek.sourceMs : undefined;
              const clip = clips[clipIndexAt(clips, timeMs)];
              return clip?.sourceId === asset.id && film.main.includes(clip)
                ? clip.sourceInMs + timeMs - clip.startMs
                : undefined;
            }}
            onToggleMore={onToggleMore}
            onMove={props.onMove}
            onRemove={props.onRemove}
            onOpenVolume={props.onOpenVolume}
            onAssetUpdated={props.onAssetUpdated}
            onCopied={(project, assetId) => {
              props.onProjectUpdated(project);
              props.onSelectedAssetChange(assetId);
            }}
          />
        )}
      </FilmViewer>
      {moreOpen && !onlyInIntro && (
        <aside id="sw-inspector-pane" className="sw-inspector-pane is-open" aria-label="更多設定">
          <ClipInspector
            asset={asset}
            index={index}
            editing={editing}
            externalOpening={props.externalOpeningId === asset.id}
            mediaInsertions={insertionData?.insertions ?? NO_CARD_INSERTIONS}
            availableMediaCount={Math.max(
              0,
              props.project.timelineOrder.length + props.project.pendingAssetIds.length - 1,
            )}
            insertionOccurrenceCount={insertionData?.occurrences ?? 0}
            photoSoundDelayMs={props.project.photoSoundDelayMs}
            outputRanges={props.outputRangesByAsset.get(asset.id)}
            outputRangeScopeLabel={
              props.gridOutputIncludeIntro
                ? "串聯成品時間（含片頭＋即將開始提示頁，依目前轉出預設估算）"
                : "串聯成品時間（正片內相對時間，不含片頭＋提示頁）"
            }
            onClose={onToggleMore}
            onOpen={props.onOpen}
            onOpenExternalDirect={props.onOpenExternalDirect}
            onOpenExternalOptions={props.onOpenExternalOptions}
            onOpenVolume={props.onOpenVolume}
            onOpenMaterialAnalysis={props.onOpenMaterialAnalysis}
            onOpenMediaInsertion={props.onOpenMediaInsertion}
          />
        </aside>
      )}
    </>
  );
}

/**
 * 剪輯: 素材 (cards or list) | the film and the selected clip's tools | 更多設定 (only when opened).
 * Below 1280px 更多設定 is an overlay.
 */
export function SourcesWorkspace(props: SourcesWorkspaceProps) {
  const { assets, film, clock, selectedAssetId, onSelectedAssetChange, wideLibrary } = props;
  const [moreOpen, setMoreOpen] = useState(false);
  // Nothing selected yet (or the selection was removed): the first clip is shown.
  const selectedIndex = Math.max(
    0,
    assets.findIndex((asset) => asset.id === selectedAssetId),
  );
  const selected = assets[selectedIndex];
  /** The playhead is over an intro clip whose footage is not in the main film, so there is nothing here to edit. */
  const onlyInIntro =
    !assets.some((asset) => asset.id === selectedAssetId) &&
    film.intro.some((clip) => clip.assetId === selectedAssetId);

  const subtitleCountByAsset = useMemo(() => {
    const counts = new Map<string, number>();
    for (const cue of props.project.subtitleCues)
      if (cue.sourceAssetId) counts.set(cue.sourceAssetId, (counts.get(cue.sourceAssetId) ?? 0) + 1);
    return counts;
  }, [props.project.subtitleCues]);

  // The cards are memoized: they get handlers that never change and read the newest props through this.
  const latest = useRef(props);
  latest.current = props;
  const showClip = useCallback((assetId: string) => {
    const { film: shown, clock: playback, onSelectedAssetChange: select } = latest.current;
    select(assetId);
    const clip = shown.main.find((item) => item.assetId === assetId);
    if (clip) playback.seek(clip.startMs);
    // Completely cut out, or its length is not known yet: it has no place in the film, so show its own picture.
    else playback.showFrame({ assetId, sourceMs: 0 });
  }, []);
  const playClip = useCallback(
    (assetId: string) => {
      showClip(assetId);
      if (!latest.current.film.main.some((item) => item.assetId === assetId)) return;
      latest.current.onShowFilm();
      latest.current.clock.play();
    },
    [showClip],
  );
  const previewTrim = useCallback((assetId: string, sourceMs: number) => {
    if (latest.current.selectedAssetId !== assetId) latest.current.onSelectedAssetChange(assetId);
    latest.current.clock.showFrame({ assetId, sourceMs });
  }, []);
  const trim = useCallback(async (assetId: string, range: PreviewRange) => {
    try {
      const result = await window.sourceApp.setPreviewRange(assetId, range);
      latest.current.onAssetUpdated(result.asset);
      latest.current.onProjectUpdated(result.project);
      return true;
    } catch (reason) {
      latest.current.onError(userErrorMessage(reason));
      return false;
    }
  }, []);

  // The film changed under a resting playhead (trim, reorder, copy, removal): stay with the clip that was edited.
  useEffect(() => {
    const { peek, playing, timeMs } = clock.get();
    if (peek) {
      const at = filmTimeOf(film.main, peek.assetId, peek.sourceMs);
      if (at !== undefined) clock.seek(at);
      return;
    }
    const clips = filmClips(film);
    const reached = clips[clipIndexAt(clips, timeMs)]?.assetId;
    const known = assets.some((asset) => asset.id === selectedAssetId);
    // Nothing was chosen yet: leave the playhead at the start.
    if (playing || !selectedAssetId || !reached || reached === selectedAssetId) return;
    const clip = known && film.main.find((item) => item.assetId === selectedAssetId);
    if (clip) clock.seek(clip.startMs);
    else if (!known) onSelectedAssetChange(reached);
  }, [clock, film]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !activeModal()) setMoreOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className={`sw-workspace${moreOpen ? " is-more-open" : ""}${wideLibrary ? " is-library-wide" : ""}`}>
      <section className="sw-library" aria-label="素材">
        {props.header}
        {props.toolbar}
        <div className="sw-library__scroll">
          <AssetGrid
            project={props.project}
            assets={assets}
            viewMode={props.viewMode}
            selectedAssetId={onlyInIntro ? undefined : selected?.id}
            externalOpeningId={props.externalOpeningId}
            draggingAssetId={props.draggingAssetId}
            dragTargetAssetId={props.dragTargetAssetId}
            insertionDataByAsset={props.insertionDataByAsset}
            subtitleCountByAsset={subtitleCountByAsset}
            onSelect={showClip}
            onPlay={playClip}
            onOpenExternalDirect={props.onOpenExternalDirect}
            onOpenExternalOptions={props.onOpenExternalOptions}
            onRemove={props.onRemove}
            onAssetUpdated={props.onAssetUpdated}
            onGridDragStart={props.onGridDragStart}
            onGridDragEnter={props.onGridDragEnter}
            onGridDragEnd={props.onGridDragEnd}
            onTrimPreview={previewTrim}
            onTrim={trim}
          />
          {props.footer}
        </div>
      </section>
      {!wideLibrary && <ColumnDivider id="sources" label="調整素材與預覽的寬度" />}
      {wideLibrary ? null : selected ? (
        <SelectedClip
          asset={selected}
          onlyInIntro={onlyInIntro}
          index={selectedIndex}
          assets={assets}
          moreOpen={moreOpen}
          onToggleMore={() => setMoreOpen((open) => !open)}
          onClipReached={onSelectedAssetChange}
          props={props}
        />
      ) : (
        <section className="sw-viewer" aria-label="預覽">
          <p className="sw-empty">把素材放進影片後，會在這裡連續播放。</p>
        </section>
      )}
      {moreOpen && !wideLibrary && (
        <button
          className="sw-scrim"
          type="button"
          aria-hidden="true"
          tabIndex={-1}
          onClick={() => setMoreOpen(false)}
        />
      )}
    </div>
  );
}
