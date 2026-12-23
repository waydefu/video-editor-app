/**
 * Segmented single-pass render planning (M4-B).
 *
 * The timeline is split into segments that are rendered by independent FFmpeg
 * processes straight to the final codec, then joined by stream copy. A cut is
 * placed in the middle of a clip body (never inside a transition), so each
 * segment only needs the clips that overlap it, and every output frame is
 * decoded, filtered and encoded exactly once.
 */

/** Output frame duration of the 30000/1001 render grid, in seconds. */
export const OUTPUT_FRAME_SECONDS = 1001 / 30000;
/** Frames decoded before a mid-clip cut and trimmed away, so the frames at the cut match a full-clip decode. */
export const SEGMENT_PREROLL_FRAMES = 30;
/** Shortest clip body (outside transitions) that may hold a cut. */
const MINIMUM_CUT_BODY_FRAMES = 30;

export interface SegmentPlanClip {
  durationMs: number;
  /** A seek into this clip leaves every later frame unchanged (no time-dependent picture filters). */
  cuttable: boolean;
}

export interface RenderSegment {
  /** First global output frame of the segment. */
  startFrame: number;
  /** Global output frame after the segment. */
  endFrame: number;
  firstClip: number;
  lastClip: number;
  /** Local frame of `firstClip` where decoding starts. */
  seekFrames: number;
  /** Frames decoded before `startFrame` and trimmed away. */
  prerollFrames: number;
  /**
   * How much later `firstClip`'s frame 0 appears than its exact timeline
   * position (xfade starts on the next whole frame). Later transitions in the
   * segment must start this much earlier than the decoded durations suggest.
   */
  firstClipLagSeconds: number;
}

export interface SegmentedRenderPlan {
  /** Global frame at which each clip's first frame (or its incoming transition) appears. */
  clipStartFrames: number[];
  /** Frames that end inside the timeline, as the single-graph master encodes them. */
  totalFrames: number;
  segments: RenderSegment[];
}

/**
 * Global start frame of each clip in an xfade chain: xfade starts blending at
 * the first output frame whose timestamp reaches the clip's offset.
 */
export function clipStartFrames(durationsMs: number[], transitionSeconds: number): number[] {
  return timelineSeconds(durationsMs, transitionSeconds).starts.map(firstFrameAtOrAfter);
}

function firstFrameAtOrAfter(seconds: number): number {
  return Math.max(0, Math.ceil(seconds / OUTPUT_FRAME_SECONDS - 1e-9));
}

/** Exact xfade offsets and timeline length, accumulated in the same order as the filter graph builder. */
function timelineSeconds(durationsMs: number[], transitionSeconds: number): { starts: number[]; total: number } {
  let accumulatedSeconds = durationsMs[0] / 1000;
  const starts = durationsMs.map((durationMs, index) => {
    if (index === 0) return 0;
    const startSeconds = accumulatedSeconds - transitionSeconds;
    accumulatedSeconds += durationMs / 1000 - transitionSeconds;
    return startSeconds;
  });
  return { starts, total: accumulatedSeconds };
}

/**
 * Split a transition-only (xfade) timeline into segments of at most
 * `maxClipsPerSegment` clips or about `targetSegmentFrames` frames. A segment
 * grows past the clip limit only when none of its clips can hold a cut.
 */
export function planRenderSegments(
  clips: SegmentPlanClip[],
  transitionSeconds: number,
  limits: { maxClipsPerSegment: number; targetSegmentFrames: number },
): SegmentedRenderPlan {
  const timeline = timelineSeconds(
    clips.map((clip) => clip.durationMs),
    transitionSeconds,
  );
  const startSeconds = timeline.starts;
  const starts = startSeconds.map(firstFrameAtOrAfter);
  // The single-graph master is encoded with -shortest against exact-length
  // audio, which keeps only frames that end inside the timeline. The picture
  // must not outlast the audio either: a later -c:v copy -shortest pass would
  // cut it on packet (decode-order) boundaries and drop frames.
  const totalFrames = Math.floor(timeline.total / OUTPUT_FRAME_SECONDS + 1e-9);
  const transitionFrames = Math.ceil(transitionSeconds / OUTPUT_FRAME_SECONDS) + 1;
  const maxClips = Math.max(2, Math.floor(limits.maxClipsPerSegment));
  const segments: RenderSegment[] = [];
  let current: RenderSegment = {
    startFrame: 0,
    endFrame: totalFrames,
    firstClip: 0,
    lastClip: 0,
    seekFrames: 0,
    prerollFrames: 0,
    firstClipLagSeconds: 0,
  };
  const cutFrame = (clip: number): number | undefined => {
    if (!clips[clip].cuttable) return undefined;
    const bodyStart = starts[clip] + (clip === 0 ? 0 : transitionFrames);
    const bodyEnd = starts[clip + 1] - 1;
    if (bodyEnd - bodyStart < MINIMUM_CUT_BODY_FRAMES) return undefined;
    return Math.floor((bodyStart + bodyEnd) / 2);
  };
  for (let clip = 0; clip < clips.length - 1; clip += 1) {
    const clipCount = clip - current.firstClip + 1;
    const frames = starts[clip + 1] - current.startFrame;
    if (clipCount < maxClips && frames < limits.targetSegmentFrames) continue;
    let cut = cutFrame(clip);
    // The clip limit bounds memory: rather than grow past it, end the segment at the nearest earlier clip that
    // can hold a cut.
    for (let earlier = clip - 1; cut === undefined && clipCount >= maxClips && earlier > current.firstClip; earlier--) {
      cut = cutFrame(earlier);
      if (cut !== undefined) clip = earlier;
    }
    if (cut === undefined || cut <= current.startFrame) continue;
    segments.push({ ...current, endFrame: cut, lastClip: clip });
    const localCut = cut - starts[clip];
    // Start decoding on a multiple of 3 frames (exactly 100100 µs), so every
    // timestamp in the segment is the single-graph timestamp minus a whole
    // number of microseconds and xfade rounds exactly as the full timeline does.
    let prerollFrames = Math.min(SEGMENT_PREROLL_FRAMES, localCut);
    while ((cut - prerollFrames) % 3 !== 0) prerollFrames -= 1;
    current = {
      startFrame: cut,
      endFrame: totalFrames,
      firstClip: clip,
      lastClip: clip,
      seekFrames: localCut - prerollFrames,
      prerollFrames,
      firstClipLagSeconds: starts[clip] * OUTPUT_FRAME_SECONDS - startSeconds[clip],
    };
  }
  segments.push({ ...current, lastClip: clips.length - 1 });
  return { clipStartFrames: starts, totalFrames, segments };
}
