import { selectBgmTracksForScopes } from "../../shared/bgm-placement";
import {
  DEFAULT_MAIN_START_CARD_OPTIONS,
  type MainStartCardOptions,
  type ProjectManifest,
  type SubtitleCueReviewStatus,
  type UserPreferences,
} from "../../shared/domain";
import { mainStartCardLines } from "../../shared/main-start-card";
import { buildTimelinePlan, placeMainStartCard } from "../../shared/timeline-plan";

export interface OverviewBlock {
  key: string;
  startMs: number;
  endMs: number;
  label: string;
  /** Asset card to locate when the block is clicked. */
  assetId?: string;
  kind?: "VIDEO" | "IMAGE";
  status?: SubtitleCueReviewStatus;
}

/** A piece of footage in the finished film. */
export interface FilmClip extends OverviewBlock {
  /** The source that is seen and heard; differs from `assetId` for footage inserted into another clip. */
  sourceId: string;
  sourceInMs: number;
  mediaInsertionId?: string;
  /** The intro clip or insertion whose own music and sound settings apply. */
  audioInstanceId?: string;
  /** Generated page with these lines instead of footage. */
  textLines?: string[];
  /** The page's settings and the moment of a source behind its text. */
  card?: { options: MainStartCardOptions; background?: { assetId: string; atMs: number } };
}

export interface TimelineOverviewModel {
  totalMs: number;
  /** Where the main film starts. */
  introMs: number;
  intro: FilmClip[];
  /** 「正片即將開始」 between the two, when the output adds it. */
  startCard?: FilmClip;
  main: FilmClip[];
  bgm: OverviewBlock[];
  cues: OverviewBlock[];
}

/** Every clip of the finished film in order. */
export const filmClips = (film: TimelineOverviewModel): FilmClip[] => [
  ...film.intro,
  ...(film.startCard ? [film.startCard] : []),
  ...film.main,
];

/** The output settings that decide what comes before the main film and where the music plays. */
export type OverviewOutputDefaults = Pick<UserPreferences["renderDefaults"], "prependIntro" | "mainBgmScopes"> &
  Partial<Pick<UserPreferences["renderDefaults"], "mainStartCard">>;

/**
 * One axis from `buildTimelinePlan`: 片頭 first when the output includes it, then 正片 (starting at its outputStartMs). MAIN cues live on the
 * 正片 clock, INTRO cues on the 片頭 clock; both are shifted onto the shared axis here. BGM follows the output settings.
 */
export function buildTimelineOverview(
  project: ProjectManifest,
  output?: OverviewOutputDefaults,
): TimelineOverviewModel {
  const assets = new Map(project.sources.map((asset) => [asset.id, asset] as const));
  const anchors = new Map((project.mediaInsertions ?? []).map((item) => [item.id, item.anchorVideoAssetId] as const));
  // The same plan the renderer uses (intro + main with the project's transition), so boundaries match the output.
  const plan = buildTimelinePlan(project, {
    includeIntro: output?.prependIntro !== false,
    transitionSeconds: project.timelineTransitionSeconds,
  });
  const firstMain = plan.clips.find((clip) => clip.scope === "MAIN");
  // MAIN cues start at the first main clip; INTRO cues at 0.
  const introEndMs = plan.clips.filter((clip) => clip.scope === "INTRO").at(-1)?.outputEndMs ?? 0;
  const card = output?.mainStartCard ?? DEFAULT_MAIN_START_CARD_OPTIONS;
  const cardPlace =
    output?.prependIntro && introEndMs && firstMain
      ? placeMainStartCard(introEndMs, plan.transitionMs, card)
      : undefined;
  const mainOriginMs = cardPlace?.mainStartMs ?? firstMain?.outputStartMs ?? plan.durationMs;
  const shiftMs = firstMain ? mainOriginMs - firstMain.outputStartMs : 0;
  const clipBlock = (clip: (typeof plan.clips)[number], index: number): FilmClip => {
    const asset = assets.get(clip.assetId);
    return {
      key: `${clip.scope}-${clip.segmentId ?? clip.mediaInsertionId ?? clip.assetId}-${index}`,
      startMs: clip.outputStartMs + (clip.scope === "MAIN" ? shiftMs : 0),
      endMs: clip.outputEndMs + (clip.scope === "MAIN" ? shiftMs : 0),
      label: asset?.fileName ?? "（找不到素材）",
      assetId: (clip.mediaInsertionId ? anchors.get(clip.mediaInsertionId) : undefined) ?? clip.assetId,
      kind: asset?.kind,
      sourceId: clip.assetId,
      sourceInMs: clip.inMs,
      mediaInsertionId: clip.mediaInsertionId,
      audioInstanceId: clip.segmentId ?? clip.mediaInsertionId,
    };
  };
  const blocks = plan.clips.map((clip, i) => [clip.scope, clipBlock(clip, i)] as const);
  const cardBackground =
    plan.clips.find((clip) => clip.scope === "INTRO" && clip.segmentId === card.backgroundIntroSegmentId) ?? firstMain;
  const musicScopes = { intro: true, main: true, ...output?.mainBgmScopes };
  const cues = project.subtitleCues.filter((cue) => introEndMs || cue.timelineScope !== "INTRO");
  return {
    totalMs: plan.durationMs + shiftMs,
    introMs: mainOriginMs,
    intro: blocks.filter(([scope]) => scope === "INTRO").map(([, block]) => block),
    main: blocks.filter(([scope]) => scope === "MAIN").map(([, block]) => block),
    ...(cardPlace && {
      startCard: {
        key: "START-CARD",
        startMs: cardPlace.startMs,
        endMs: cardPlace.endMs,
        label: "即將開始提示頁",
        sourceId: "",
        sourceInMs: 0,
        textLines: mainStartCardLines(card).map((line) => line.text),
        card: {
          options: card,
          background: cardBackground && { assetId: cardBackground.assetId, atMs: cardBackground.inMs },
        },
      },
    }),
    bgm: selectBgmTracksForScopes(
      project.bgmTracks,
      { intro: Boolean(introEndMs && output?.prependIntro) && musicScopes.intro, main: musicScopes.main },
      introEndMs ? { introEndMs: cardPlace?.startMs ?? introEndMs, mainStartMs: mainOriginMs } : undefined,
    ).map((track) => ({
      key: track.id,
      startMs: track.timelineInMs,
      endMs: track.timelineOutMs,
      label: track.fileName,
    })),
    cues: cues.map((cue) => {
      const offset = cue.timelineScope === "INTRO" ? 0 : mainOriginMs;
      return {
        key: cue.id,
        startMs: offset + cue.startMs,
        endMs: offset + cue.endMs,
        label: cue.text,
        status: cue.reviewStatus ?? "CONFIRMED",
      };
    }),
  };
}

/** Index of the clip that owns this moment: during a cross-fade that is the one coming in. */
export function clipIndexAt(clips: readonly FilmClip[], timeMs: number): number {
  let index = 0;
  while (index + 1 < clips.length && clips[index + 1].startMs <= timeMs) index += 1;
  return index;
}

/** Where a moment of a source is in the film; undefined when that moment is cut out. */
export function filmTimeOf(clips: readonly FilmClip[], assetId: string, sourceMs: number): number | undefined {
  const clip = clips.find(
    (item) =>
      item.sourceId === assetId &&
      !item.mediaInsertionId &&
      sourceMs >= item.sourceInMs &&
      sourceMs < item.sourceInMs + item.endMs - item.startMs,
  );
  return clip && clip.startMs + sourceMs - clip.sourceInMs;
}
